import { CodeFontSection } from "../code-font-section";
import { ReadingFontSection } from "../reading-font-section";
import { UiFontSection } from "../ui-font-section";

/** The three fonts, each set on its own: UI, reading (Markdown), code. */
export function FontSection() {
  return (
    <div className="space-y-6">
      <UiFontSection />
      <ReadingFontSection />
      <CodeFontSection />
    </div>
  );
}
