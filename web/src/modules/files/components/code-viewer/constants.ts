import { codeOptions } from "@/lib/highlight";

/**
 * The hovered line's blame, after its code (GitLens' current-line blame):
 * the line element carries the text in `data-alder-blame`. The code view
 * draws in a shadow root, so the rule goes in with its own CSS.
 */
export const CODE_CSS = `${codeOptions.unsafeCSS}
[data-alder-blame]::after {
  content: attr(data-alder-blame);
  margin-left: 3em;
  opacity: 0.45;
  font-style: italic;
  white-space: pre;
  pointer-events: none;
  user-select: none;
}`;
