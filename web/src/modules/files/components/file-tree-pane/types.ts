/** What the explorer's rows can do (VS Code explorer actions). */
export type ExplorerActions = {
  open: (path: string) => void;
  pin: (path: string) => void;
  openDiff: (path: string) => void;
  findInFolder: (dir: string) => void;
  showFileHistory: (path: string) => void;
  showFolderHistory: (dir: string) => void;
};
