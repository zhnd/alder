import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect } from "react";

export function useService() {
  // After the first render. Not after a frame: WebKit runs no animation
  // frames in a hidden window, so it would wait for the window to show.
  // Headless E2E keeps the window hidden without focus; disable CSS animations
  // so Radix popovers/menus settle immediately without rAF.
  useEffect(() => {
    if (window.__alderE2EHeadless) {
      const style = document.createElement("style");
      style.textContent = "*,*::before,*::after{animation-duration:0s!important;transition-duration:0s!important;}";
      document.head.appendChild(style);
      return;
    }
    void getCurrentWindow().show();
  }, []);
}
