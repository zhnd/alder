import { ask } from "@tauri-apps/plugin-dialog";

/** Answers for the end-to-end tests, which WebDriver cannot click in a native dialog (`e2e/app.mts`). */
type TestAnswers = { answers: boolean[]; asked: string[] };

declare global {
  interface Window {
    __alderE2E?: TestAnswers;
    /** Set by `windows.rs` in headless E2E runs so `show-window` keeps the window hidden. */
    __alderE2EHeadless?: boolean;
    /** Registered by `useEditing` in headless E2E runs so `typeInCode` can place the editor caret without a visible window. */
    __alderFocusEditor?: (line: number) => boolean;
  }
}

/**
 * Selector matching open modal dialogs (excluding Radix Popovers, which also
 * render `role="dialog"` without `aria-modal` or `data-slot="dialog-content"`).
 */
export const MODAL_DIALOG_SELECTOR =
  '[data-slot="dialog-content"], [role="dialog"][aria-modal="true"], [role="alertdialog"]';

/** Whether a modal dialog is currently open on top of the workbench. */
export function hasModalDialog(): boolean {
  return document.querySelector(MODAL_DIALOG_SELECTOR) !== null;
}

/**
 * A native yes / no dialog. When an end-to-end test has set
 * `window.__alderE2E`, its next answer is used instead (no answer left: no)
 * and the message is recorded, so the test can check what was asked.
 */
export async function askUser(message: string, options: Parameters<typeof ask>[1]): Promise<boolean> {
  const test = window.__alderE2E;
  if (test) {
    test.asked.push(message);
    return test.answers.shift() ?? false;
  }
  return ask(message, options);
}
