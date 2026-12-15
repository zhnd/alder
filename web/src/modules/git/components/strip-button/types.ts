import type { ReactNode } from "react";

export type Props = {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
};
