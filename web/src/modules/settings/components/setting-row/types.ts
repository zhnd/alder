import type { ReactNode } from "react";

export type SettingRowProps = {
  label: string;
  description?: ReactNode;
  /** The control's id, so clicking the label works it (a switch); leave out for a group of buttons. */
  htmlFor?: string;
  children: ReactNode;
};
