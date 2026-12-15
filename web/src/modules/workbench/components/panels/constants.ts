/** The main area's card on the ground: a hairline edge and a faint lift, nothing more.
 *  Uses `overflow-clip` instead of `overflow-hidden` so WebKit clips the rounded corners
 *  without promoting an extra scroll-container backing layer around the code view. */
export const ISLAND =
  "flex h-full min-h-0 flex-col overflow-clip rounded-[14px] bg-island shadow-[0_0_0_1px_rgb(0_0_0/0.055),0_1px_2px_rgb(0_0_0/0.03),0_8px_24px_-12px_rgb(0_0_0/0.08)] dark:shadow-[0_0_0_1px_rgb(255_255_255/0.06),0_8px_24px_-12px_rgb(0_0_0/0.5)]";

/** The side bar: on the ground beside the card, with the activity bar (no card of its own). */
export const SIDE = "flex h-full min-h-0 flex-col overflow-clip";
