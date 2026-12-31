//! 3-way JSON merge for cross-window persisted Zustand stores.
//! Preserves concurrent edits across separate keys, unique string arrays,
//! and arrays of `{ "id": "..." }` objects while respecting schema versions.

use std::collections::{HashMap, HashSet};

pub(super) fn merge_store(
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
