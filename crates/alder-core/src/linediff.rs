//! Which lines changed between two texts: the diff views' change blocks.
//!
//! git's Myers diff, from gitoxide (`gix::diff::blob`, the imara-diff
//! library): before comparing it sets aside lines found on one side only and
//! caps the work on long, repetitive inputs, so even two 40,000-line files
//! rewritten every other line take a millisecond, where a plain Myers diff
//! (what the page's diff library runs) takes over a minute. The blocks
//! match `git diff`'s. The page turns them into hunks with the context it
//! is set to show.

use std::hash::Hash;

use gix::diff::blob::{Algorithm, Diff, InternedInput, Interner};
use serde::Serialize;

/// One change: lines `[old_start, old_end)` of the old text became lines
/// `[new_start, new_end)` of the new, 0-based; an empty range is a pure
/// insertion or deletion. As `[old_start, old_end, new_start, new_end]`,
/// which keeps a diff of 100,000 changes small.
pub type Block = [u32; 4];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct LineChanges {
    /// The changes, in order.
    pub exact: Vec<Block>,
    /// The changes when whitespace inside lines is ignored (the diff setting,
    /// git's `-w`); `None` when they are the same as `exact`.
    pub ignoring_whitespace: Option<Vec<Block>>,
}

/// The change blocks between two texts, with and without whitespace.
/// Lines end after each `\n`, as the page's diff views split them, so a
/// last line without its newline differs from the same line with one.
pub fn line_changes(old: &str, new: &str) -> LineChanges {
    let exact = blocks(old.split_inclusive('\n'), new.split_inclusive('\n'));
    let stripped = blocks(
        old.split_inclusive('\n').map(strip_whitespace),
        new.split_inclusive('\n').map(strip_whitespace),
    );
    LineChanges {
        ignoring_whitespace: (stripped != exact).then_some(stripped),
        exact,
    }
}

fn blocks<T: Hash + Eq + AsRef<[u8]>>(
    old: impl Iterator<Item = T>,
    new: impl Iterator<Item = T>,
) -> Vec<Block> {
    let mut input = InternedInput {
        before: Vec::new(),
        after: Vec::new(),
        interner: Interner::new(0),
    };
    input.update_before(old);
    input.update_after(new);
    let mut diff = Diff::compute(Algorithm::Myers, &input);
    // git's slider rules: where an ambiguous change sits (which of two equal `}` lines)
    diff.postprocess_lines(&input);
    diff.hunks()
        .map(|h| [h.before.start, h.before.end, h.after.start, h.after.end])
        .collect()
}

/// A line without the whitespace inside it, keeping its newline: lines that
/// differ only in indentation, spacing or line ending (`\r\n`) then compare
/// equal. The same characters as the page's `\s` (Unicode whitespace and
/// the byte order mark).
fn strip_whitespace(line: &str) -> String {
    line.chars()
        .filter(|c| *c == '\n' || !(c.is_whitespace() || *c == '\u{feff}'))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The new text, rebuilt from the old one and the new lines in the blocks.
    fn apply(old: &str, new: &str, blocks: &[Block]) -> String {
        let a: Vec<&str> = old.split_inclusive('\n').collect();
        let b: Vec<&str> = new.split_inclusive('\n').collect();
        let mut out = String::new();
        let mut at = 0;
        for &[o0, o1, n0, n1] in blocks {
            assert!(
                o0 as usize >= at && o0 <= o1 && n0 <= n1,
                "blocks out of order: {blocks:?}"
            );
            out.extend(a[at..o0 as usize].iter().copied());
            out.extend(b[n0 as usize..n1 as usize].iter().copied());
            at = o1 as usize;
        }
        out.extend(a[at..].iter().copied());
        out
    }

    #[test]
    fn blocks_rebuild_the_new_text() {
        // a small linear congruential generator: the same cases every run
        let mut seed = 1u64;
        let mut next = move |n: u64| {
            seed = (seed.wrapping_mul(1_103_515_245).wrapping_add(12_345)) % 2_147_483_648;
            seed % n
        };
        let pool = ["a", "b", "c", "}", "", "x y", "  z", "a\r"];
        for _ in 0..5000 {
            let text = |next: &mut dyn FnMut(u64) -> u64| {
                let lines: Vec<&str> = (0..next(30)).map(|_| pool[next(8) as usize]).collect();
                let mut s = lines.join("\n");
                if next(3) > 0 {
                    s.push('\n');
                }
                s
            };
            let old = text(&mut next);
            let new = text(&mut next);
            let changes = line_changes(&old, &new);
            assert_eq!(apply(&old, &new, &changes.exact), new, "{old:?} -> {new:?}");
            // ignoring whitespace, the blocks rebuild the new text up to whitespace
            let strip = |t: &str| {
                t.split_inclusive('\n')
                    .map(strip_whitespace)
                    .collect::<String>()
            };
            let ws = changes
                .ignoring_whitespace
                .as_ref()
                .unwrap_or(&changes.exact);
            assert_eq!(
                strip(&apply(&old, &new, ws)),
                strip(&new),
                "{old:?} -> {new:?}"
            );
        }
    }

    #[test]
    fn finds_changed_lines() {
        let c = line_changes("a\nb\nc\n", "a\nB\nc\nd\n");
        assert_eq!(c.exact, vec![[1, 2, 1, 2], [3, 3, 3, 4]]);
        assert_eq!(c.ignoring_whitespace, None);
        assert_eq!(line_changes("", "").exact, Vec::<Block>::new());
        assert_eq!(line_changes("", "a").exact, vec![[0, 0, 0, 1]]);
        assert_eq!(line_changes("a\n", "").exact, vec![[0, 1, 0, 0]]);
    }

    #[test]
    fn a_missing_final_newline_is_a_change() {
        assert_eq!(line_changes("a\nb\n", "a\nb").exact, vec![[1, 2, 1, 2]]);
    }

    #[test]
    fn whitespace_changes_can_be_ignored() {
        let c = line_changes("fn f() {\n  x;\n}\n", "fn f() {\n    x ;\r\n}\n");
        assert_eq!(c.exact, vec![[1, 2, 1, 2]]);
        assert_eq!(c.ignoring_whitespace, Some(vec![]));
        assert_eq!(
            line_changes("a\n  \nb\n", "a\n\nb\n").ignoring_whitespace,
            Some(vec![])
        );
        // a last line of spaces only is still a line
        let c = line_changes("a\n  ", "a\n");
        assert_eq!(c.exact, vec![[1, 2, 1, 1]]);
        assert_eq!(c.ignoring_whitespace, None);
    }

    #[test]
    fn large_rewrites_stay_fast() {
        let old: String = (0..40_000).map(|i| format!("line {i}\n")).collect();
        let new: String = (0..40_000)
            .map(|i| {
                if i % 2 == 0 {
                    format!("line {i} changed\n")
                } else {
                    format!("line {i}\n")
                }
            })
            .collect();
        let start = std::time::Instant::now();
        let c = line_changes(&old, &new);
        assert_eq!(c.exact.len(), 20_000);
        // a millisecond in release, more in a debug build; the page's library took a minute
        assert!(start.elapsed().as_secs() < 5, "took {:?}", start.elapsed());
    }
}
