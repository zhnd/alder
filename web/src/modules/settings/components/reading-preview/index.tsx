/** A few lines of rendered Markdown in the reading font (the preview's own styles). */
export function ReadingPreview() {
  return (
    <div className="md-preview mt-2 rounded-lg border bg-muted/60 px-5 py-4">
      <h3>阅读预览 Reading</h3>
      <p>
        Alder 只读不写：改代码是 agent 的事，你在这里读它改了什么。The quick brown fox jumps over the lazy dog,
        <code>git diff</code> 里的代码用代码字体。
      </p>
    </div>
  );
}
