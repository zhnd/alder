"use client";

import { useService } from "./use-service";

/**
 * Shows the window once the page has rendered: the app opens each window
 * hidden (crates/alder/src/windows.rs `open`), since the webview is white
 * until the page's first frame, which flashed in the dark theme. The theme is
 * set before that frame (next-themes), so the window appears in its colours.
 */
export function ShowWindow() {
  useService();
  return null;
}
