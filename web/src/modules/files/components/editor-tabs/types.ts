import type { ChangeKind } from "@/api";

import type { Tab } from "../../editor-store";

export type Props = {
  worktree: string;
  tabs: Tab[];
  active: string | null;
  changed: Map<string, ChangeKind>;
  /** Files with unsaved edits. */
  dirty: Set<string>;
  onSelect: (path: string) => void;
  onPin: (path: string) => void;
  onClose: (path: string) => void;
  onCloseOthers: (path: string) => void;
  onCloseRight: (path: string) => void;
  onCloseUnchanged: () => void;
  onCloseAll: () => void;
};
