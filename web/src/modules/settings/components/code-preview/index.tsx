/** What the code views will look like: plain text in the code font's CSS variables. */
export function CodePreview() {
  return (
    <div className="bg-muted/20 px-4 py-3.5">
      <div className="mb-2 text-[12px] text-muted-foreground">预览</div>
      <pre
        className="overflow-x-auto rounded-md border border-border/70 bg-background px-4 py-3 text-foreground/90"
        style={{
          fontFamily: "var(--diffs-font-family)",
          fontSize: "var(--diffs-font-size)",
          lineHeight: "var(--diffs-line-height)",
          fontFeatureSettings: "var(--diffs-font-features)",
        }}
      >
        {SAMPLE}
      </pre>
    </div>
  );
}

const SAMPLE = `// 0O 1lI {} [] => != >= === -> <=
const big = files.filter((f) => f.size >= 1024);
if (big.length !== 0) console.log(\`共 \${big.length} 个大文件\`);`;
