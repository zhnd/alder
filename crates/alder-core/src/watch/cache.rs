//! Generation-tagged incremental caches for `git status` and `PathList`
//! held per active [`super::Watch`].

use std::collections::BTreeSet;
use std::sync::Arc;

use crate::git::Change;
use crate::pathlist::PathList;

/// Above this many paths changed since the last value, compute afresh
/// instead of updating the last value for each of them.
const MAX_PATCH_PATHS: usize = 256;

/// A cached value tagged with the change generation it was computed at, so a
/// result computed while files were changing is never stored. When only some
/// paths changed, the last value is kept with them, so the next caller can
/// update it for those paths instead of starting over (a `git status` limited
/// to them takes ~15 ms where the whole one takes ~200 ms in a large repository).
pub(super) struct Cached<T> {
    generation: u64,
    value: Option<Arc<T>>,
    /// The last value and the paths changed since; `None` when it must be
    /// computed afresh.
    stale: Option<(Arc<T>, BTreeSet<String>)>,
    /// While `value` and `stale` are both `None` (a full scan is in flight),
    /// record small `touch()` bursts here so `store()` can turn the finished
    /// scan into a `stale` base instead of discarding it (preventing livelock
    /// under continuous agent edits). Cleared on `invalidate()` or overflow.
    in_flight: Option<(u64, BTreeSet<String>)>,
}

impl<T> Default for Cached<T> {
    fn default() -> Self {
        Self {
            generation: 0,
            value: None,
            stale: None,
            in_flight: None,
        }
    }
}

impl<T> Cached<T> {
    /// Anything may have changed: the next caller computes afresh.
    pub(super) fn invalidate(&mut self) {
        self.value = None;
        self.stale = None;
        self.in_flight = None;
        self.generation += 1;
    }

    /// `paths` changed: keep the last value to update for them, unless too
    /// many paths changed since it was computed.
    pub(super) fn touch(&mut self, paths: &BTreeSet<String>) {
        let prev_gen = self.generation;
        self.generation += 1;
        let base = match (self.value.take(), self.stale.take()) {
            (Some(value), _) => Some((value, BTreeSet::new())),
            (None, stale) => stale,
        };
        if let Some((value, mut changed)) = base {
            changed.extend(paths.iter().cloned());
            self.stale = (changed.len() <= MAX_PATCH_PATHS).then_some((value, changed));
            self.in_flight = None;
        } else {
            // No cached value yet (a full scan may be running at `prev_gen` or earlier):
            // accumulate touched paths so `store(scan_gen, v)` can populate `stale`.
            match &mut self.in_flight {
                Some((_, changed)) => {
                    changed.extend(paths.iter().cloned());
                    if changed.len() > MAX_PATCH_PATHS {
                        self.in_flight = None;
                    }
                }
                None => {
                    if paths.len() <= MAX_PATCH_PATHS {
                        self.in_flight = Some((prev_gen, paths.clone()));
                    }
                }
            }
        }
    }

    pub(super) fn get(&self) -> std::result::Result<Arc<T>, Stale<T>> {
        self.value.clone().ok_or_else(|| Stale {
            generation: self.generation,
            base: self
                .stale
                .as_ref()
                .map(|(value, changed)| (value.clone(), changed.iter().cloned().collect())),
        })
    }

    pub(super) fn store(&mut self, generation: u64, value: Arc<T>) {
        if self.generation == generation {
            self.value = Some(value);
            self.stale = None;
            self.in_flight = None;
        } else if self.value.is_none()
            && self.stale.is_none()
            && self
                .in_flight
                .as_ref()
                .is_some_and(|(base_gen, _)| *base_gen <= generation)
            && let Some((_, changed)) = self.in_flight.take()
        {
            // Only `touch()` calls happened since this scan started (no `invalidate()` or
            // overflow): keep the finished scan as a stale base so the next caller patches
            // incrementally instead of re-running a full scan.
            self.stale = Some((value, changed));
        }
    }
}

/// What a caller needs when the cache has no current value: the generation to
/// store its result at, and the last value with the paths changed since, when
/// updating it is enough.
pub(crate) struct Stale<T> {
    pub(crate) generation: u64,
    pub(crate) base: Option<(Arc<T>, Vec<String>)>,
}

#[derive(Default)]
pub(super) struct Caches {
    /// Changed by any change; computed afresh after git's own state changes.
    pub(super) status: Cached<Vec<Change>>,
    /// Changed only by creates / removes / renames.
    pub(super) paths: Cached<PathList>,
}
