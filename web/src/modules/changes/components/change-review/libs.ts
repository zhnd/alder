/** Whether a key press goes to a text box (comment, find panel, or shadow-root editable diff), not review shortcuts. */
export function isTyping(e: KeyboardEvent) {
  const target = e.composedPath()[0] ?? e.target;
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.closest("input, textarea, select, [contenteditable='true']") !== null;
}
