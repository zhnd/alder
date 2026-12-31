/** A few lines of rendered Markdown in the reading font (the preview's own styles). */
export function ReadingPreview() {
  return (
    <div className="bg-muted/20 px-4 py-3.5">
      <div className="mb-2 text-[12px] text-muted-foreground">预览</div>
      <div className="md-preview rounded-md border border-border/70 bg-background px-4 py-3.5">
        <h3>阅读预览 Reading</h3>
        <p>
          Alder 专注快速阅读与精准审阅：随时追踪 agent 的改动，必要时直接就地微调。The quick brown fox jumps over the
          lazy dog，<code>git diff</code> 里的代码使用代码字体。
        </p>
      </div>
    </div>
  );
}
