export type StaticCodeProps = {
  code: string;
  lang: string;
  showLineNumbers?: boolean;
  wrap?: boolean;
  /** Optional explicit theme mode override (e.g. Settings preview toggling light/dark). */
  mode?: "light" | "dark";
};
