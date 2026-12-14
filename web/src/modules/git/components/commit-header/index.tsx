"use client";

import { Check, Copy } from "lucide-react";

import { absTime, relTime } from "@/lib/time";

import { CommitFileRow } from "../commit-file-row";
import { Initials } from "../initials";
import { RefBadge } from "../ref-badge";
import type { Props } from "./types";
import { useService } from "./use-service";

const MAX_REFS = 8;
const MAX_INLINE_FILES = 200;

export function CommitHeader(props: Props) {
  const { c, truncated, loadingPatch, showFiles = true, onOpenCommit, onFile, onOpenFile } = props;
  const { copied, stash, body, add, del, copy } = useService(props);

  return (
    <header className="mx-auto max-w-4xl px-8 pt-6 pb-5">
      {c.refs.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-1.5">
          {c.refs.slice(0, MAX_REFS).map((r) => (
            <RefBadge key={`${r.kind}:${r.name}`} r={r} />
          ))}
          {c.refs.length > MAX_REFS && (
            <span className="text-[11.5px] text-muted-foreground">+{c.refs.length - MAX_REFS}</span>
          )}
        </div>
      )}
      <h1 className="font-heading text-[22px] leading-snug font-semibold tracking-[-0.005em]">{c.subject}</h1>
      {body && <p className="mt-2.5 text-[14px] leading-[1.7] whitespace-pre-wrap text-foreground/80">{body}</p>}

      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px]">
        <span className="flex items-center gap-2" title={c.email}>
          <Initials name={c.author} />
          <span className="font-semibold">{c.author}</span>
        </span>
        <span className="text-muted-foreground" title={absTime(c.time)}>
          {absTime(c.time)}（{relTime(c.time)}）
        </span>
        {c.committer !== c.author && <span className="text-muted-foreground">由 {c.committer} 提交</span>}
        <button
          type="button"
          onClick={copy}
          className="flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[12.5px] hover:bg-chrome-hover"
          title="复制完整提交号"
        >
          {c.sha.slice(0, 10)}
          {copied ? <Check className="size-3" /> : <Copy className="size-3 text-muted-foreground" />}
        </button>
        {c.parents.length > 0 && (
          <span className="flex items-center gap-1.5 text-muted-foreground">
            {stash ? "保存时所在的提交" : c.parents.length > 1 ? "合并自" : "父提交"}
            {(stash ? c.parents.slice(0, 1) : c.parents).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => onOpenCommit(p)}
                className="font-mono text-[12.5px] text-signal hover:underline"
              >
                {p.slice(0, 7)}
              </button>
            ))}
          </span>
        )}
      </div>

      {showFiles ? (
        <section className="mt-6">
          <h2 className="mb-2 flex items-baseline gap-3 text-[13px] font-semibold text-muted-foreground">
            <span>{c.files.length} 个文件改动</span>
            <span className="font-mono text-[12.5px] font-normal">
              <span className="text-git-add">+{add}</span> <span className="text-git-del">−{del}</span>
            </span>
            {c.parents.length > 1 && !stash && <span className="font-normal">相对第一个父提交</span>}
            {stash && <span className="font-normal">相对保存时所在的提交</span>}
          </h2>
          <ul className="rounded-lg border">
            {c.files.slice(0, MAX_INLINE_FILES).map((f) => (
              <CommitFileRow key={f.path} f={f} onClick={() => onFile(f.path)} onOpen={() => onOpenFile(f.path)} />
            ))}
          </ul>
          {c.files.length > MAX_INLINE_FILES && (
            <p className="mt-2 text-[12px] text-muted-foreground">
              仅内联显示前 {MAX_INLINE_FILES} 个文件（共 {c.files.length.toLocaleString()}{" "}
              个），展开左侧文件栏可浏览全部
            </p>
          )}
        </section>
      ) : (
        (c.parents.length > 1 || stash) && (
          <p className="mt-3 text-[12.5px] text-muted-foreground">
            {stash ? "相对保存时所在的提交" : "相对第一个父提交"}
          </p>
        )
      )}
      {loadingPatch && <p className="mt-3 text-[13px] text-muted-foreground">正在读取 diff…</p>}
      {truncated && (
        <p className="mt-3 text-[13px] text-muted-foreground">这个提交的改动太大，只显示了前一部分文件的 diff</p>
      )}
    </header>
  );
}
