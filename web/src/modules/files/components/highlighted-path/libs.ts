/**
 * Elide a long directory path from the left (`…/parent/child`) while keeping
 * the trailing folder segments (and as many matched characters as fit) visible.
 */
export function elideDirectoryPath(
  dir: string,
  positions: readonly number[],
  maxChars = 48,
): { text: string; positions: number[] } {
  if (dir.length <= maxChars) {
    return { text: dir, positions: [...positions] };
  }

  // Reserve 2 chars for "…/"
  const budget = Math.max(8, maxChars - 2);
  const segs = dir.split("/");

  // Walk backward from the last segment until adding another segment exceeds budget
  let tailStart = dir.length;
  let used = 0;
  for (let i = segs.length - 1; i >= 0; i--) {
    const segLen = segs[i].length;
    const extra = used === 0 ? segLen : segLen + 1;
    if (used > 0 && used + extra > budget) break;
    used += extra;
    tailStart -= extra;
  }

  // If the last segment alone exceeded budget, slice its tail cleanly
  if (tailStart === dir.length) {
    tailStart = Math.max(0, dir.length - budget);
  }

  const sliced = dir.slice(tailStart);
  const text = `…/${sliced}`;
  const shift = 2 - tailStart;
  const remapped: number[] = [];
  for (const p of positions) {
    if (p >= tailStart) remapped.push(p + shift);
  }
  return { text, positions: remapped };
}
