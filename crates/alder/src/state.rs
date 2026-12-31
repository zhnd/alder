//! What the app remembers between runs: one JSON file per store of the page
//! (projects, settings, open tabs, review marks...) in the app's data folder,
//! `state/<name>.json`.
//!
//! The page loads them all with one call at start, then saves a store each
//! time it changes. Saves are kept in memory and written shortly after, all
//! at once (a store can change many times a second while the user works),
//! and when the app quits. Each file is written whole to a temporary file,
//! then renamed over the old one, so a crash never leaves half a file.

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::mpsc::{self, RecvTimeoutError};
use std::time::Duration;

use parking_lot::Mutex;
use serde::Serialize;
use tauri::{AppHandle, Emitter, State, Webview};

use crate::error::{CommandError, CommandResult};

/// How long a save waits for more saves before the files are written.
const WRITE_DELAY: Duration = Duration::from_millis(300);
/// Maximum revision snapshots kept per shared store for 3-way multi-window merges.
const MAX_HISTORY: usize = 32;

/// Only stores shared across windows need multi-revision merge history; window-local
/// and potentially large stores (such as `drafts`) keep only their latest snapshot.
fn max_history_for(name: &str) -> usize {
    match name {
        "preferences" | "projects" | "project-tabs" | "worktree-tabs" | "changes-reviewed"
        | "changes-comments" => MAX_HISTORY,
        _ => 1,
    }
}

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct StateEntry {
    pub value: String,
    pub rev: u64,
}

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct StateSetResult {
    pub rev: u64,
    pub merged: bool,
}

#[derive(Default)]
struct StoreRecord {
    rev: u64,
    value: Option<String>,
    /// Bounded revision log: `(rev, source_webview_label, parsed_json)`.
    history: VecDeque<(u64, Option<String>, serde_json::Value)>,
    /// Last raw incoming JSON written by each webview at a given `base_rev`,
    /// so rapid consecutive writes from one window before rehydrating merge
    /// against its own previous write instead of reverting it.
    client_base: HashMap<String, (u64, serde_json::Value)>,
}

pub struct StateFiles {
    dir: PathBuf,
    stores: Mutex<HashMap<String, StoreRecord>>,
    dirty: Mutex<HashSet<String>>,
    /// One write at a time: the writer, a flush before a restart, the last one at exit.
    writing: Mutex<()>,
    wake: mpsc::Sender<()>,
}

impl StateFiles {
    /// Read every store from `dir` and start the writer.
    pub fn open(dir: PathBuf) -> Arc<Self> {
        let stores = read_all(&dir)
            .into_iter()
            .map(|(name, (text, parsed))| {
                let history = parsed
                    .map(|val| VecDeque::from([(1, None, val)]))
                    .unwrap_or_default();
                (
                    name,
                    StoreRecord {
                        rev: 1,
                        value: Some(text),
                        history,
                        client_base: HashMap::new(),
                    },
                )
            })
            .collect();
        let (tx, rx) = mpsc::channel();
        let files = Arc::new(Self {
            dir,
            stores: Mutex::new(stores),
            dirty: Mutex::default(),
            writing: Mutex::default(),
            wake: tx,
        });
        let writer = Arc::downgrade(&files);
        std::thread::Builder::new()
            .name("state-writer".into())
            .spawn(move || {
                // wait for a save, then for a quiet moment, then write everything pending
                while rx.recv().is_ok() {
                    loop {
                        match rx.recv_timeout(WRITE_DELAY) {
                            Ok(()) => continue,
                            Err(RecvTimeoutError::Timeout) => break,
                            Err(RecvTimeoutError::Disconnected) => return,
                        }
                    }
                    match writer.upgrade() {
                        Some(files) => files.flush(),
                        None => return,
                    }
                }
            })
            .expect("spawn state writer");
        files
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    pub fn get_value(&self, name: &str) -> Option<String> {
        self.stores.lock().get(name).and_then(|r| r.value.clone())
    }

    /// Release per-window merge baselines when a window is destroyed.
    pub fn drop_webview(&self, label: &str) {
        let mut stores = self.stores.lock();
        for record in stores.values_mut() {
            record.client_base.remove(label);
        }
    }

    /// Write every store saved since the last write. Called by the writer and
    /// when the app quits.
    pub fn flush(&self) {
        let _one = self.writing.lock();
        let names: Vec<String> = self.dirty.lock().drain().collect();
        for name in names {
            let value = self.stores.lock().get(&name).and_then(|r| r.value.clone());
            let path = self.dir.join(format!("{name}.json"));
            let result = match value {
                Some(v) => write_atomic(&path, &pretty(&v)),
                None => std::fs::remove_file(&path).or_else(|e| match e.kind() {
                    std::io::ErrorKind::NotFound => Ok(()),
                    _ => Err(e),
                }),
            };
            if let Err(e) = result {
                tracing::error!("saving {}: {e}", path.display());
                // Re-queue so a transient disk error is retried on the next save or shutdown flush.
                self.dirty.lock().insert(name);
            }
        }
    }

    fn set_merged(
        &self,
        name: String,
        incoming_str: String,
        source: Option<&str>,
        base_rev: Option<u64>,
    ) -> CommandResult<StateSetResult> {
        let limit = max_history_for(&name);
        if limit <= 1 {
            // Single-snapshot local stores (such as `drafts`) skip AST allocation and 3-way merging.
            serde_json::from_str::<serde::de::IgnoredAny>(&incoming_str)
                .map_err(|_| CommandError::bad_request(format!("{name}: not valid JSON")))?;
            let rev = {
                let mut stores = self.stores.lock();
                let record = stores.entry(name.clone()).or_default();
                record.rev += 1;
                record.value = Some(incoming_str);
                record.history.clear();
                record.client_base.clear();
                record.rev
            };
            self.dirty.lock().insert(name);
            let _ = self.wake.send(());
            return Ok(StateSetResult { rev, merged: false });
        }

        let incoming_val: serde_json::Value = serde_json::from_str(&incoming_str)
            .map_err(|_| CommandError::bad_request(format!("{name}: not valid JSON")))?;
        let res = {
            let mut stores = self.stores.lock();
            let record = stores.entry(name.clone()).or_default();
            let cross_window = match base_rev {
                Some(base_r) if record.rev > base_r && record.value.is_some() => record
                    .history
                    .iter()
                    .any(|(r, src, _)| *r > base_r && src.as_deref() != source),
                _ => false,
            };

            let (final_str, final_val, was_merged) = if cross_window {
                let base_r = base_rev.expect("checked above");
                let base_val = source
                    .and_then(|s| record.client_base.get(s))
                    .filter(|(r, _)| *r == base_r)
                    .map(|(_, v)| v.clone())
                    .or_else(|| {
                        record
                            .history
                            .iter()
                            .find(|(r, _, _)| *r == base_r)
                            .map(|(_, _, v)| v.clone())
                    });
                let current_val = record.history.back().map(|(_, _, v)| v.clone());
                match (base_val, current_val) {
                    (Some(b), Some(c)) => {
                        let merged_val = merge_store(&b, &c, &incoming_val);
                        let was_merged = merged_val != incoming_val;
                        if let Some(s) = source {
                            record
                                .client_base
                                .insert(s.to_owned(), (base_r, incoming_val.clone()));
                        }
                        if was_merged {
                            let s = serde_json::to_string(&merged_val).map_err(|e| {
                                CommandError::bad_request(format!("{name}: serialize merged: {e}"))
                            })?;
                            (s, merged_val, true)
                        } else {
                            (incoming_str, incoming_val, false)
                        }
                    }
                    _ => {
                        if let Some(s) = source {
                            record.client_base.remove(s);
                        }
                        (incoming_str, incoming_val, false)
                    }
                }
            } else {
                if let Some(s) = source {
                    record.client_base.remove(s);
                }
                (incoming_str, incoming_val, false)
            };

            record.rev += 1;
            record.value = Some(final_str);
            record
                .history
                .push_back((record.rev, source.map(str::to_owned), final_val));
            while record.history.len() > limit {
                record.history.pop_front();
            }
            StateSetResult {
                rev: record.rev,
                merged: was_merged,
            }
        };
        self.dirty.lock().insert(name);
        let _ = self.wake.send(());
        Ok(res)
    }

    fn remove(&self, name: String) -> u64 {
        let rev = {
            let mut stores = self.stores.lock();
            let record = stores.entry(name.clone()).or_default();
            record.rev += 1;
            record.value = None;
            record.history.clear();
            record.client_base.clear();
            record.rev
        };
        self.dirty.lock().insert(name);
        let _ = self.wake.send(());
        rev
    }
}

fn read_all(dir: &Path) -> HashMap<String, (String, Option<serde_json::Value>)> {
    let mut values = HashMap::new();
    let Ok(entries) = std::fs::read_dir(dir) else {
        return values;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path
            .file_name()
            .and_then(|n| n.to_str())
            .and_then(|n| n.strip_suffix(".json"))
            .filter(|n| valid_name(n))
        else {
            continue;
        };
        match std::fs::read_to_string(&path) {
            // a file edited by hand into invalid JSON is left alone; the store starts from its defaults
            Ok(text) if max_history_for(name) <= 1 => {
                match serde_json::from_str::<serde::de::IgnoredAny>(&text) {
                    Ok(_) => {
                        values.insert(name.to_owned(), (text, None));
                    }
                    Err(_) => tracing::warn!("ignoring {}: not valid JSON", path.display()),
                }
            }
            Ok(text) => match serde_json::from_str::<serde_json::Value>(&text) {
                Ok(parsed) => {
                    values.insert(name.to_owned(), (text, Some(parsed)));
                }
                Err(_) => tracing::warn!("ignoring {}: not valid JSON", path.display()),
            },
            Err(e) => tracing::warn!("reading {}: {e}", path.display()),
        }
    }
    values
}

fn merge_store(
    base: &serde_json::Value,
    current: &serde_json::Value,
    incoming: &serde_json::Value,
) -> serde_json::Value {
    if let (Some(b), Some(c), Some(i)) =
        (base.as_object(), current.as_object(), incoming.as_object())
        && let (Some(bv), Some(cv), Some(iv)) =
            (b.get("version"), c.get("version"), i.get("version"))
        && let (Some(bs), Some(cs), Some(is)) = (b.get("state"), c.get("state"), i.get("state"))
    {
        if bv == cv && cv == iv && bs.is_object() && cs.is_object() && is.is_object() {
            let mut out = i.clone();
            out.insert("state".into(), merge_json(bs, cs, is));
            out.insert("version".into(), cv.clone());
            return serde_json::Value::Object(out);
        }
        if let (Some(cn), Some(in_n)) = (cv.as_u64(), iv.as_u64())
            && in_n < cn
        {
            return current.clone();
        }
        return incoming.clone();
    }
    merge_json(base, current, incoming)
}

fn as_unique_strings(val: &serde_json::Value) -> Option<Vec<&str>> {
    let arr = val.as_array()?;
    let mut out = Vec::with_capacity(arr.len());
    let mut seen = HashSet::with_capacity(arr.len());
    for item in arr {
        let s = item.as_str()?;
        if !seen.insert(s) {
            return None;
        }
        out.push(s);
    }
    Some(out)
}

fn as_id_objects(val: &serde_json::Value) -> Option<Vec<(&str, &serde_json::Value)>> {
    let arr = val.as_array()?;
    let mut out = Vec::with_capacity(arr.len());
    let mut seen = HashSet::with_capacity(arr.len());
    for item in arr {
        let id = item.as_object()?.get("id")?.as_str()?;
        if !seen.insert(id) {
            return None;
        }
        out.push((id, item));
    }
    Some(out)
}

fn merge_json(
    base: &serde_json::Value,
    current: &serde_json::Value,
    incoming: &serde_json::Value,
) -> serde_json::Value {
    if incoming == base {
        return current.clone();
    }
    if current == base || current == incoming {
        return incoming.clone();
    }

    match (base, current, incoming) {
        (
            serde_json::Value::Object(b),
            serde_json::Value::Object(c),
            serde_json::Value::Object(i),
        ) => {
            let mut out = serde_json::Map::new();
            let mut seen = HashSet::new();
            for k in c.keys().chain(i.keys()) {
                if !seen.insert(k) {
                    continue;
                }
                let bv = b.get(k);
                let cv = c.get(k);
                let iv = i.get(k);
                let merged = if iv == bv {
                    cv.cloned()
                } else if cv == bv || cv == iv {
                    iv.cloned()
                } else if let (Some(bv), Some(cv), Some(iv)) = (bv, cv, iv) {
                    Some(merge_json(bv, cv, iv))
                } else {
                    iv.cloned()
                };
                if let Some(v) = merged {
                    out.insert(k.clone(), v);
                }
            }
            serde_json::Value::Object(out)
        }
        (serde_json::Value::Array(_), serde_json::Value::Array(_), serde_json::Value::Array(_)) => {
            if let (Some(bs), Some(cs), Some(is)) = (
                as_unique_strings(base),
                as_unique_strings(current),
                as_unique_strings(incoming),
            ) {
                let base_set: HashSet<&str> = bs.into_iter().collect();
                let inc_set: HashSet<&str> = is.iter().copied().collect();
                let mut out: Vec<serde_json::Value> = Vec::new();
                let mut present: HashSet<&str> = HashSet::new();
                for s in cs {
                    if !(base_set.contains(s) && !inc_set.contains(s)) && present.insert(s) {
                        out.push(serde_json::Value::String(s.to_owned()));
                    }
                }
                for s in is {
                    if !base_set.contains(s) && present.insert(s) {
                        out.push(serde_json::Value::String(s.to_owned()));
                    }
                }
                return serde_json::Value::Array(out);
            }
            if let (Some(bo), Some(co), Some(io)) = (
                as_id_objects(base),
                as_id_objects(current),
                as_id_objects(incoming),
            ) {
                let base_map: HashMap<&str, &serde_json::Value> = bo.into_iter().collect();
                let cur_map: HashMap<&str, &serde_json::Value> = co.iter().copied().collect();
                let inc_map: HashMap<&str, &serde_json::Value> = io.iter().copied().collect();
                let mut out = Vec::new();
                for (id, cur_item) in co {
                    let in_base = base_map.get(id).copied();
                    let in_inc = inc_map.get(id).copied();
                    match (in_base, in_inc) {
                        (Some(_), None) => {} // removed in incoming
                        (Some(b_item), Some(i_item)) => {
                            out.push(merge_json(b_item, cur_item, i_item));
                        }
                        (None, Some(i_item)) => {
                            if cur_item == i_item {
                                out.push(cur_item.clone());
                            } else {
                                out.push(i_item.clone());
                            }
                        }
                        (None, None) => out.push(cur_item.clone()),
                    }
                }
                for (id, inc_item) in io {
                    if !base_map.contains_key(id) && !cur_map.contains_key(id) {
                        out.push(inc_item.clone());
                    }
                }
                return serde_json::Value::Array(out);
            }
            incoming.clone()
        }
        _ => incoming.clone(),
    }
}

/// Indented, so the files can be read and edited by hand.
fn pretty(json: &str) -> String {
    serde_json::from_str::<serde_json::Value>(json)
        .and_then(|v| serde_json::to_string_pretty(&v))
        .map(|mut s| {
            s.push('\n');
            s
        })
        .unwrap_or_else(|_| json.to_owned())
}

/// Write the whole file next to its place with a unique temp name, then move it there.
pub fn write_atomic(path: &Path, contents: &str) -> std::io::Result<()> {
    use std::sync::atomic::{AtomicU64, Ordering};
    static SEQ: AtomicU64 = AtomicU64::new(0);
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let seq = SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = path.with_extension(format!("json.{}.{seq}.tmp", std::process::id()));
    std::fs::write(&tmp, contents)?;
    if let Err(err) = std::fs::rename(&tmp, path) {
        let _ = std::fs::remove_file(&tmp);
        return Err(err);
    }
    Ok(())
}

/// Store names become file names: letters, digits and dashes only.
fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn check_name(name: &str) -> CommandResult<()> {
    if valid_name(name) {
        Ok(())
    } else {
        Err(CommandError::bad_request(format!(
            "invalid store name: {name}"
        )))
    }
}

/// Every saved store, by name, as the JSON the page saved together with its revision.
#[tauri::command]
pub fn state_load(files: State<'_, Arc<StateFiles>>) -> HashMap<String, StateEntry> {
    files
        .stores
        .lock()
        .iter()
        .filter_map(|(k, r)| {
            r.value.as_ref().map(|v| {
                (
                    k.clone(),
                    StateEntry {
                        value: v.clone(),
                        rev: r.rev,
                    },
                )
            })
        })
        .collect()
}

/// One saved store, read again after another window changed it.
#[tauri::command]
pub fn state_get(files: State<'_, Arc<StateFiles>>, name: String) -> Option<StateEntry> {
    files.stores.lock().get(&name).and_then(|r| {
        r.value.as_ref().map(|v| StateEntry {
            value: v.clone(),
            rev: r.rev,
        })
    })
}

/// Told to every window when one saves a store: the windows that share it
/// (`source` is the one that saved) read it again when their revision lags.
#[derive(Clone, Serialize)]
struct StateChanged<'a> {
    name: &'a str,
    source: &'a str,
    rev: u64,
}

/// Save a store. Like the other state commands it is not `async`: Tauri runs
/// those on the main thread one after another, in the order the page sent
/// them, so an older save never lands after a newer one (async commands
/// would run side by side). Each is a map update and a small parse.
#[tauri::command(rename_all = "snake_case")]
pub fn state_set(
    app: AppHandle,
    webview: Webview,
    files: State<'_, Arc<StateFiles>>,
    name: String,
    value: String,
    base_rev: Option<u64>,
) -> CommandResult<StateSetResult> {
    check_name(&name)?;
    let res = files.set_merged(name.clone(), value, Some(webview.label()), base_rev)?;
    let _ = app.emit(
        "state-changed",
        StateChanged {
            name: &name,
            source: webview.label(),
            rev: res.rev,
        },
    );
    Ok(res)
}

#[tauri::command]
pub fn state_remove(
    app: AppHandle,
    webview: Webview,
    files: State<'_, Arc<StateFiles>>,
    name: String,
) -> CommandResult<()> {
    check_name(&name)?;
    let rev = files.remove(name.clone());
    let _ = app.emit(
        "state-changed",
        StateChanged {
            name: &name,
            source: webview.label(),
            rev,
        },
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("alder-state-{label}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    fn parse(s: &str) -> serde_json::Value {
        serde_json::from_str(s).unwrap()
    }

    #[test]
    fn names_cannot_leave_the_folder() {
        assert!(valid_name("changes-reviewed"));
        assert!(valid_name("git-view"));
        assert!(!valid_name(""));
        assert!(!valid_name("../x"));
        assert!(!valid_name("a/b"));
        assert!(!valid_name("a.b"));
    }

    #[test]
    fn saves_reach_the_disk_and_load_again() {
        let dir = temp_dir("disk");
        let files = StateFiles::open(dir.clone());
        let res = files
            .set_merged(
                "projects".into(),
                r#"{"state":{"paths":["/a"]},"version":1}"#.into(),
                Some("main"),
                None,
            )
            .unwrap();
        assert_eq!(res.rev, 1);
        assert!(!res.merged);
        files.flush();
        let text = std::fs::read_to_string(dir.join("projects.json")).unwrap();
        assert!(text.contains("\n"), "written indented");
        let again = StateFiles::open(dir.clone());
        let loaded = parse(&again.get_value("projects").unwrap());
        assert_eq!(loaded["state"]["paths"][0], "/a");
        files.remove("projects".into());
        files.flush();
        assert!(!dir.join("projects.json").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn merges_concurrent_worktrees_in_reviewed_store() {
        let dir = temp_dir("reviewed");
        let files = StateFiles::open(dir.clone());
        let init = r#"{"state":{"byWorktree":{"/wt1":{"paths":["a.ts"],"stale":[],"at":100}}},"version":1}"#;
        let r1 = files
            .set_merged("changes-reviewed".into(), init.into(), Some("w1"), None)
            .unwrap();

        // w1 adds /wt1/b.ts from r1
        let w1_next = r#"{"state":{"byWorktree":{"/wt1":{"paths":["a.ts","b.ts"],"stale":[],"at":200}}},"version":1}"#;
        let r2 = files
            .set_merged(
                "changes-reviewed".into(),
                w1_next.into(),
                Some("w1"),
                Some(r1.rev),
            )
            .unwrap();
        assert!(!r2.merged);

        // w2 concurrently edits /wt2 from r1 (before seeing r2)
        let w2_next = r#"{"state":{"byWorktree":{"/wt1":{"paths":["a.ts"],"stale":[],"at":100},"/wt2":{"paths":["c.ts"],"stale":[],"at":210}}},"version":1}"#;
        let r3 = files
            .set_merged(
                "changes-reviewed".into(),
                w2_next.into(),
                Some("w2"),
                Some(r1.rev),
            )
            .unwrap();
        assert!(r3.merged);

        let merged = parse(&files.get_value("changes-reviewed").unwrap());
        assert_eq!(
            merged["state"]["byWorktree"]["/wt1"]["paths"],
            serde_json::json!(["a.ts", "b.ts"])
        );
        assert_eq!(
            merged["state"]["byWorktree"]["/wt2"]["paths"],
            serde_json::json!(["c.ts"])
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn merges_string_arrays_preserving_adds_and_removals() {
        let dir = temp_dir("strings");
        let files = StateFiles::open(dir.clone());
        let init = r#"{"state":{"paths":["/a","/b"]},"version":1}"#;
        let r1 = files
            .set_merged("projects".into(), init.into(), Some("w1"), None)
            .unwrap();

        // w1 adds /c
        files
            .set_merged(
                "projects".into(),
                r#"{"state":{"paths":["/a","/b","/c"]},"version":1}"#.into(),
                Some("w1"),
                Some(r1.rev),
            )
            .unwrap();

        // w2 removes /a and adds /d from r1
        let r3 = files
            .set_merged(
                "projects".into(),
                r#"{"state":{"paths":["/b","/d"]},"version":1}"#.into(),
                Some("w2"),
                Some(r1.rev),
            )
            .unwrap();
        assert!(r3.merged);
        let merged = parse(&files.get_value("projects").unwrap());
        assert_eq!(
            merged["state"]["paths"],
            serde_json::json!(["/b", "/c", "/d"])
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn merges_id_object_arrays_in_comments_store() {
        let dir = temp_dir("comments");
        let files = StateFiles::open(dir.clone());
        let init = r#"{"state":{"byWorktree":{"/wt":{"comments":[{"id":"1","text":"old"},{"id":"2","text":"keep"}],"at":1}}},"version":1}"#;
        let r1 = files
            .set_merged("changes-comments".into(), init.into(), Some("w1"), None)
            .unwrap();

        // w1 adds comment id=3 and edits id=1
        files
            .set_merged(
                "changes-comments".into(),
                r#"{"state":{"byWorktree":{"/wt":{"comments":[{"id":"1","text":"edited-by-w1"},{"id":"2","text":"keep"},{"id":"3","text":"from-w1"}],"at":2}}},"version":1}"#.into(),
                Some("w1"),
                Some(r1.rev),
            )
            .unwrap();

        // w2 concurrently deletes id=2 and adds id=4 from r1
        let r3 = files
            .set_merged(
                "changes-comments".into(),
                r#"{"state":{"byWorktree":{"/wt":{"comments":[{"id":"1","text":"old"},{"id":"4","text":"from-w2"}],"at":3}}},"version":1}"#.into(),
                Some("w2"),
                Some(r1.rev),
            )
            .unwrap();
        assert!(r3.merged);

        let merged = parse(&files.get_value("changes-comments").unwrap());
        let comments = merged["state"]["byWorktree"]["/wt"]["comments"]
            .as_array()
            .unwrap();
        let ids: Vec<&str> = comments.iter().map(|c| c["id"].as_str().unwrap()).collect();
        assert_eq!(ids, vec!["1", "3", "4"]);
        assert_eq!(comments[0]["text"], "edited-by-w1");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn rapid_consecutive_writes_from_same_window_respect_client_base() {
        let dir = temp_dir("client-base");
        let files = StateFiles::open(dir.clone());
        let init = r#"{"state":{"paths":[]},"version":1}"#;
        let r1 = files
            .set_merged("projects".into(), init.into(), Some("w1"), None)
            .unwrap();

        // w2 concurrently adds /y
        files
            .set_merged(
                "projects".into(),
                r#"{"state":{"paths":["/y"]},"version":1}"#.into(),
                Some("w2"),
                Some(r1.rev),
            )
            .unwrap();

        // w1 writes +/x then -/x rapidly while still at base_rev=r1.rev
        let r3 = files
            .set_merged(
                "projects".into(),
                r#"{"state":{"paths":["/x"]},"version":1}"#.into(),
                Some("w1"),
                Some(r1.rev),
            )
            .unwrap();
        assert!(r3.merged);
        assert_eq!(
            parse(&files.get_value("projects").unwrap())["state"]["paths"],
            serde_json::json!(["/y", "/x"])
        );

        let r4 = files
            .set_merged(
                "projects".into(),
                r#"{"state":{"paths":[]},"version":1}"#.into(),
                Some("w1"),
                Some(r1.rev),
            )
            .unwrap();
        assert!(r4.merged);
        assert_eq!(
            parse(&files.get_value("projects").unwrap())["state"]["paths"],
            serde_json::json!(["/y"])
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn single_window_rapid_writes_do_not_trigger_merge() {
        let dir = temp_dir("single-window");
        let files = StateFiles::open(dir.clone());
        let r1 = files
            .set_merged(
                "projects".into(),
                r#"{"state":{"paths":["/a"]},"version":1}"#.into(),
                Some("w1"),
                None,
            )
            .unwrap();
        let r2 = files
            .set_merged(
                "projects".into(),
                r#"{"state":{"paths":["/a","/b"]},"version":1}"#.into(),
                Some("w1"),
                Some(r1.rev),
            )
            .unwrap();
        // Rapid second write still referencing r1.rev, but only w1 wrote
        let r3 = files
            .set_merged(
                "projects".into(),
                r#"{"state":{"paths":["/a","/b","/c"]},"version":1}"#.into(),
                Some("w1"),
                Some(r1.rev),
            )
            .unwrap();
        assert!(!r2.merged);
        assert!(!r3.merged);
        assert_eq!(
            parse(&files.get_value("projects").unwrap())["state"]["paths"],
            serde_json::json!(["/a", "/b", "/c"])
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn version_mismatch_keeps_newer_schema() {
        let base = parse(r#"{"state":{"a":1},"version":1}"#);
        let current = parse(r#"{"state":{"a":1,"b":2},"version":2}"#);
        let incoming = parse(r#"{"state":{"a":3},"version":1}"#);
        assert_eq!(merge_store(&base, &current, &incoming), current);

        let upgrade = parse(r#"{"state":{"a":3},"version":3}"#);
        assert_eq!(merge_store(&base, &current, &upgrade), upgrade);
    }

    #[test]
    fn local_store_skips_ast_history_and_drop_webview_clears_client_base() {
        let dir = temp_dir("local-and-drop");
        let files = StateFiles::open(dir.clone());
        assert!(
            files
                .set_merged("drafts".into(), "{bad json".into(), Some("w1"), None)
                .is_err()
        );
        let r1 = files
            .set_merged(
                "drafts".into(),
                r#"{"state":{"a":"hello"},"version":1}"#.into(),
                Some("w1"),
                None,
            )
            .unwrap();
        assert_eq!(r1.rev, 1);
        assert!(!r1.merged);
        {
            let stores = files.stores.lock();
            let rec = stores.get("drafts").unwrap();
            assert!(rec.history.is_empty());
            assert!(rec.client_base.is_empty());
        }

        // Populate client_base in a shared store and verify drop_webview cleans it up.
        let p1 = files
            .set_merged(
                "projects".into(),
                r#"{"state":{"paths":[]},"version":1}"#.into(),
                Some("w1"),
                None,
            )
            .unwrap();
        files
            .set_merged(
                "projects".into(),
                r#"{"state":{"paths":["/y"]},"version":1}"#.into(),
                Some("w2"),
                Some(p1.rev),
            )
            .unwrap();
        files
            .set_merged(
                "projects".into(),
                r#"{"state":{"paths":["/x"]},"version":1}"#.into(),
                Some("w1"),
                Some(p1.rev),
            )
            .unwrap();
        assert!(
            files
                .stores
                .lock()
                .get("projects")
                .unwrap()
                .client_base
                .contains_key("w1")
        );
        files.drop_webview("w1");
        assert!(
            !files
                .stores
                .lock()
                .get("projects")
                .unwrap()
                .client_base
                .contains_key("w1")
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
