/** Short debounce (ms) before showing inline blame so rapid pointer sweeps skip intermediate lines while stepping feels instant. */
export const BLAME_HOVER_DELAY_MS = 90;

/** Slightly longer delay (ms) when switching lines while a HoverCard is open so crossing an adjacent line into the card never drops it. */
export const BLAME_CROSSING_DELAY_MS = 180;

/** Grace period (ms) when leaving the code surface, blame label, or hover card before dismissing the overlay. */
export const BLAME_LEAVE_GRACE_MS = 180;

/** Delay (ms) before opening the interactive commit hover card once the pointer rests on the blame label. */
export const BLAME_CARD_OPEN_DELAY_MS = 150;

/** Delay (ms) before closing the hover card when leaving the label or card. */
export const BLAME_CARD_CLOSE_DELAY_MS = 150;

/** Width (px) of the commit HoverCard, used to center it over the cursor along wide blame labels. */
export const BLAME_CARD_WIDTH = 320;

/** Minimum horizontal space (px) required after code text before rendering the inline blame overlay. */
export const BLAME_MIN_WIDTH = 64;

/** Margin (px) kept between the overlay and the right edge of the scrollable code viewport. */
export const BLAME_RIGHT_PADDING = 16;

/** Minimum left inset (px) inside the visible viewport when horizontally scrolled past short lines. */
export const BLAME_MIN_LEFT_PADDING = 12;

/** Horizontal gap between the last code character and the blame text, in `em` (matches previous `3em`). */
export const BLAME_GAP_EM = 3;
