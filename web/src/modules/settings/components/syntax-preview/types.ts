export type SyntaxPreviewProps = {
  /** Which side of the light / dark theme pair the preview currently renders. */
  mode: "light" | "dark";
  onMode: (mode: "light" | "dark") => void;
};
