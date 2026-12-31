export type CommentEditorProps = {
  initial?: string;
  onChange?: (text: string) => void;
  /** The save button's label ("评论", "保存"). */
  submitLabel: string;
  onSave: (text: string) => void;
  onCancel: () => void;
  /** The commented lines: "建议修改" (⌘G) starts a suggestion block from them. */
  code?: string;
};
