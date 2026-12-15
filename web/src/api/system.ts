// The machine the app runs on: Finder, the folder dialog, the installed fonts, links, updates.

import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";

import type { FontFaceInfo } from "@/generated/FontFaceInfo";
import type { FontFamily } from "@/generated/FontFamily";
import type { UpdateState } from "@/generated/UpdateState";

import { call, schemeUrl } from "./client";

export const systemApi = {
  /** The system's folder dialog; null when cancelled. */
  pickFolder: () => open({ directory: true, title: "选择一个 git 仓库" }),
  /** Select the file in Finder (the OS file manager). */
  reveal: (worktree: string, path: string) => call<void>("reveal", { worktree, path }),
  /** The installed font families. */
  fonts: () => call<FontFamily[]>("fonts"),
  /** Loadable faces for one installed font family (to inject `@font-face` into WKWebView). */
  fontFaces: (family: string) => call<FontFaceInfo[]>("font_faces", { family }),
  /** URL for one local font face served over the `alder://` scheme. */
  fontUrl: (family: string, index: number) => schemeUrl("font", { family, index: String(index) }),
  /** Open a web page in the browser, or a file in the editor (`vscode://…`). */
  openUrl: (url: string) => openUrl(url),
  /** The next version: the app looks for it and downloads it on its own. */
  updateState: () => call<UpdateState>("update_state"),
  /** Each change of the update state; resolves to the function that stops listening. */
  onUpdateState: (on: (state: UpdateState) => void) => listen<UpdateState>("update-state", (e) => on(e.payload)),
  /**
   * The menu bar's page commands, chosen while this window has the focus
   * (`windows.rs` sends them only to it); resolves to the function that stops listening.
   */
  onMenu: (on: (id: string) => void) => getCurrentWebviewWindow().listen<string>("menu", (e) => on(e.payload)),
  /** Install the downloaded update and start the new version. */
  restartToUpdate: () => call<void>("update_restart"),
  /** Flush pending state files and exit the application cleanly. */
  quitApp: () => call<void>("quit_app"),
  /** Match the running app's Dock / taskbar icon to the resolved light or dark theme. */
  setAppIcon: (dark: boolean) => call<void>("set_app_icon", { dark }),
};
