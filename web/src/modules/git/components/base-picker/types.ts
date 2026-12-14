export type Props = {
  worktree: string;
  value: string | null;
  suggestions: string[];
  placeholder?: string;
  ariaLabel?: string;
  onChange: (ref: string) => void;
};
