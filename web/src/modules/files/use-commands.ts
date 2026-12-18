import { usePathname } from "next/navigation";
import { toast } from "sonner";

import { api } from "@/api";
import {
  CODE_DARK_THEMES,
  CODE_LIGHT_THEMES,
  type CodeDarkThemeId,
  type CodeLightThemeId,
  resolveDarkTheme,
  resolveLightTheme,
} from "@/lib/code-themes";
import { useEditor } from "@/lib/editor-links";
import { useCodeThemeType } from "@/lib/highlight";
import { useHistoryStep, useNavigate } from "@/lib/state/location";
import { type DiffStyle, nextDiffStyle, usePreferences } from "@/lib/state/preferences";
import { updateGitView, useGitView } from "@/modules/git/git-view-store";
import { useRemoteFileLink, useShowFileHistory } from "@/modules/git/navigation";
import { useSettingsStore } from "@/modules/settings/settings-store";
import { useLivePause } from "@/modules/workbench/live-pause-store";
import { usePickerStore } from "@/modules/workbench/picker-store";
import { useSideBar } from "@/modules/workbench/side-bar-store";
import { useIsGit, useOpenWorktree } from "@/modules/workbench/worktree";

import { useEditorStore } from "./editor-store";
import { useFileParams } from "./navigation";
import { useQuickOpenStore } from "./quick-open-store";
import { openActiveFind } from "./viewer";

/** Commands about git, left out in a plain folder (not a repository). */
const GIT_COMMANDS = new Set([
  "view-changes",
  "view-git",
  "first-parent",
  "blame",
  "switch-worktree",
  "current-file-history",
  "open-remote-file",
]);

const DIFF_STYLE_COMMANDS: { style: DiffStyle; label: string; keywords: string }[] = [
  { style: "split", label: "左右对比", keywords: "split side by side" },
  { style: "fluid", label: "流式（两栏不对齐，中间连线）", keywords: "fluid kaleidoscope connectors" },
  { style: "unified", label: "上下合并", keywords: "unified inline" },
];

/** One action of the command palette (Quick Open with ">"). */
export type Command = {
  id: string;
  /** What it does, as the palette lists it. */
  label: string;
  /** Other words it is found by. */
  keywords?: string;
  /** Its own shortcut, shown beside it. */
  keys?: string;
  run: () => void;
};

/**
 * The command palette's actions (VS Code's ⌘⇧P, Tower's Quick Actions): views,
 * display toggles and the live-update pause, each found by name. Labels
 * follow the state they change ("暂停" or "继续"), so the list reads as what
 * a choice will do now. A plain folder leaves out the ones about git.
 */
/** Format macOS shortcut symbols for Windows/Linux when not running on macOS. */
function platformKeys(keys: string): string {
  if (typeof document === "undefined" || document.documentElement.dataset.platform === "macos") return keys;
  return keys
    .replaceAll("⌃⌘", "Ctrl+Alt+")
    .replaceAll("⌘", "Ctrl+")
    .replaceAll("⌃", "Ctrl+")
    .replaceAll("⌥", "Alt+")
    .replaceAll("⇧", "Shift+");
}

export function useCommands(): Command[] {
  const git = useIsGit();
  const navigate = useNavigate();
  const stepHistory = useHistoryStep();
  const pathname = usePathname();
  const prefs = {
    diffStyle: usePreferences((s) => s.diffStyle),
    diffInline: usePreferences((s) => s.diffInline),
    diffIgnoreWhitespace: usePreferences((s) => s.diffIgnoreWhitespace),
    wrap: usePreferences((s) => s.wrap),
    blame: usePreferences((s) => s.blame),
    stickyLines: usePreferences((s) => s.stickyLines),
    autoRevealTree: usePreferences((s) => s.autoRevealTree),
    fileView: usePreferences((s) => s.fileView),
    diffIndicators: usePreferences((s) => s.diffIndicators),
    diffColors: usePreferences((s) => s.diffColors),
    codeThemeLight: usePreferences((s) => s.codeThemeLight),
    codeThemeDark: usePreferences((s) => s.codeThemeDark),
    set: usePreferences((s) => s.set),
    toggleWrap: usePreferences((s) => s.toggleWrap),
    toggleBlame: usePreferences((s) => s.toggleBlame),
    toggleStickyLines: usePreferences((s) => s.toggleStickyLines),
    toggleAutoRevealTree: usePreferences((s) => s.toggleAutoRevealTree),
  };
  const codeThemeMode = useCodeThemeType();
  const isDark = codeThemeMode === "dark";
  const activeCodeThemeId = isDark
    ? resolveDarkTheme(prefs.codeThemeDark).id
    : resolveLightTheme(prefs.codeThemeLight).id;
  const codeThemeCommands: Command[] = (isDark ? CODE_DARK_THEMES : CODE_LIGHT_THEMES)
    .filter((t) => t.id !== activeCodeThemeId)
    .map((t) => ({
      id: `code-theme-${t.id}`,
      label: `代码高亮：${t.label}`,
      keywords: `code theme syntax highlight 代码 高亮 主题 ${t.id} ${t.keywords ?? ""}`,
      run: () =>
        isDark
          ? prefs.set("codeThemeDark", t.id as CodeDarkThemeId)
          : prefs.set("codeThemeLight", t.id as CodeLightThemeId),
    }));
  const worktree = useOpenWorktree();
  const { path: currentPath } = useFileParams();
  const editor = useEditor();
  const remote = useRemoteFileLink();
  const showFileHistory = useShowFileHistory();
  const openProjectPicker = usePickerStore((s) => s.openProject);
  const openWorktreeSwitcher = usePickerStore((s) => s.openWorktree);
  const firstParent = useGitView(worktree, (s) => s.firstParent === true);
  const paused = useLivePause((s) => s.paused);
  const pause = useLivePause((s) => s.pause);
  const resume = useLivePause((s) => s.resume);
  const toggleSideBar = useSideBar((s) => s.toggle);
  const showSettings = useSettingsStore((s) => s.show);
  const showQuickOpen = useQuickOpenStore((s) => s.show);
  const view = (route: string) => () => {
    if (route !== pathname) navigate({}, route);
  };
  const commands: Command[] = [
    { id: "view-files", label: "转到：文件", keywords: "explorer files tree", keys: "⌘⇧E", run: view("/") },
    { id: "view-changes", label: "转到：改动", keywords: "changes review diff", keys: "⌃⇧G", run: view("/changes") },
    { id: "view-search", label: "转到：搜索内容", keywords: "search grep find", keys: "⌘⇧F", run: view("/search") },
    { id: "view-git", label: "转到：提交图", keywords: "git graph log history", keys: "⌘⇧H", run: view("/git") },
    {
      id: "switch-project",
      label: "切换项目",
      keywords: "project switch repository repo picker",
      keys: "⌃⌘P",
      run: () => window.setTimeout(openProjectPicker, 0),
    },
    {
      id: "switch-worktree",
      label: "切换工作区",
      keywords: "worktree branch switch tab picker",
      keys: "⌃⌘W",
      run: () => window.setTimeout(openWorktreeSwitcher, 0),
    },
    ...(currentPath
      ? [
          {
            id: "copy-rel-path",
            label: "复制当前文件相对路径",
            keywords: "copy relative path file",
            run: () => {
              void navigator.clipboard
                .writeText(currentPath)
                .then(() => toast.success("已复制相对路径", { description: currentPath }))
                .catch((e) => toast.error("复制失败", { description: e instanceof Error ? e.message : String(e) }));
            },
          },
          {
            id: "reveal-current-finder",
            label: "在 Finder 中显示当前文件",
            keywords: "finder reveal explorer show file",
            run: () => {
              void api
                .reveal(worktree, currentPath)
                .catch((e) => toast.error("无法在 Finder 中显示", { description: e.message }));
            },
          },
          ...(editor
            ? [
                {
                  id: "open-current-editor",
                  label: `当前文件：${editor.label}`,
                  keywords: "external editor open vscode cursor zed",
                  run: () => editor.open(`${worktree}/${currentPath}`),
                },
              ]
            : []),
          {
            id: "current-file-history",
            label: "查看当前文件历史",
            keywords: "file history log git",
            run: () => showFileHistory(currentPath),
          },
          ...(remote
            ? [
                {
                  id: "open-remote-file",
                  label: `在 ${remote.host} 上打开当前文件`,
                  keywords: "github gitlab cnb remote browser url link",
                  run: () => void api.openUrl(remote.fileUrl(currentPath)),
                },
              ]
            : []),
        ]
      : []),
    {
      id: "find-in-file",
      label: "在当前文件中查找",
      keywords: "find search file ⌘f",
      keys: "⌘F",
      run: () => window.setTimeout(openActiveFind, 0),
    },
    {
      id: "browse-root",
      label: "浏览工作区目录文件",
      keywords: "browse folder directory root /",
      run: () => showQuickOpen("/"),
    },
    {
      id: "goto-symbol",
      label: "转到：文件中的符号",
      keywords: "symbol outline function class @",
      keys: "⌘⇧O",
      run: () => showQuickOpen("@"),
    },
    {
      id: "reopen-tab",
      label: "重新打开已关闭的标签页",
      keywords: "reopen closed tab undo",
      keys: "⌘⇧T",
      run: () => {
        const reopened = useEditorStore.getState().popClosed(worktree);
        if (reopened) navigate({ path: reopened, line: null, oldPath: null, diff: null, source: null }, "/");
      },
    },
    {
      id: "nav-back",
      label: "返回上一个位置",
      keywords: "back history jump previous",
      keys: "⌃-",
      run: () => stepHistory(-1),
    },
    {
      id: "nav-forward",
      label: "前进到下一个位置",
      keywords: "forward history jump next",
      keys: "⌃⇧-",
      run: () => stepHistory(1),
    },
    {
      id: "live",
      label: paused ? "继续实时更新" : "暂停实时更新",
      keywords: "pause resume live updates",
      keys: "⌘⇧L",
      run: paused ? resume : pause,
    },
    ...DIFF_STYLE_COMMANDS.filter((c) => c.style !== prefs.diffStyle).map((c) => ({
      id: `diff-style-${c.style}`,
      label: `diff 改为${c.label}`,
      keywords: `diff layout ${c.keywords}`,
      // M steps to the next layout: only that one's command shows it
      keys: c.style === nextDiffStyle(prefs.diffStyle) ? "M" : undefined,
      run: () => prefs.set("diffStyle", c.style),
    })),
    {
      id: "whitespace",
      label: prefs.diffIgnoreWhitespace ? "diff 显示空白变动" : "diff 忽略空白",
      keywords: "whitespace ignore -w",
      run: () => prefs.set("diffIgnoreWhitespace", !prefs.diffIgnoreWhitespace),
    },
    ...(
      [
        { value: "word", label: "diff 行内差异：按词高亮", keywords: "inline word diff" },
        { value: "char", label: "diff 行内差异：按字符高亮", keywords: "inline char character diff" },
        { value: "none", label: "diff 行内差异：关闭", keywords: "inline off none diff" },
      ] as const
    )
      .filter((opt) => opt.value !== prefs.diffInline)
      .map((opt) => ({
        id: `diff-inline-${opt.value}`,
        label: opt.label,
        keywords: opt.keywords,
        run: () => prefs.set("diffInline", opt.value),
      })),
    {
      id: "diff-indicators",
      label: prefs.diffIndicators === "bars" ? "改动行标 + − 符号" : "改动行标色条",
      keywords: "diff indicators gutter plus minus bars",
      run: () => prefs.set("diffIndicators", prefs.diffIndicators === "bars" ? "classic" : "bars"),
    },
    {
      id: "diff-colors",
      label: prefs.diffColors === "green-red" ? "改动配色改为蓝 / 橙" : "改动配色改为绿 / 红",
      keywords: "diff colors colour blind palette",
      run: () => prefs.set("diffColors", prefs.diffColors === "green-red" ? "blue-orange" : "green-red"),
    },
    {
      id: "first-parent",
      label: firstParent ? "提交图展开合并" : "提交图折叠合并",
      keywords: "git graph merges first-parent collapse",
      run: () => updateGitView(worktree, { firstParent: !firstParent }),
    },
    {
      id: "wrap",
      label: prefs.wrap ? "关闭自动换行" : "打开自动换行",
      keywords: "wrap",
      keys: "⌥Z",
      run: prefs.toggleWrap,
    },
    {
      id: "blame",
      label: prefs.blame ? "隐藏 blame" : "显示 blame",
      keywords: "blame annotate",
      keys: "⌥B",
      run: prefs.toggleBlame,
    },
    {
      id: "sticky-lines",
      label: prefs.stickyLines ? "关闭作用域吸顶（Sticky Lines）" : "开启作用域吸顶（Sticky Lines）",
      keywords: "sticky lines scroll scope header 吸顶 作用域",
      run: prefs.toggleStickyLines,
    },
    {
      id: "file-view",
      label: prefs.fileView === "tree" ? "改动文件按列表显示" : "改动文件按目录树显示",
      keywords: "list tree files",
      run: () => prefs.set("fileView", prefs.fileView === "tree" ? "list" : "tree"),
    },
    {
      id: "auto-reveal-tree",
      label: prefs.autoRevealTree ? "关闭文件树自动跟随当前文件" : "开启文件树自动跟随当前文件",
      keywords: "auto reveal locate tree follow explorer",
      run: prefs.toggleAutoRevealTree,
    },
    { id: "side-bar", label: "显示 / 隐藏侧栏", keywords: "sidebar", keys: "⌘B", run: toggleSideBar },
    ...codeThemeCommands,
    {
      id: "settings",
      label: "打开设置",
      keywords: "settings preferences theme font",
      keys: "⌘,",
      run: () => showSettings(),
    },
    {
      id: "shortcuts",
      label: "查看快捷键",
      keywords: "shortcuts keybindings hotkeys help",
      run: () => showSettings("shortcuts"),
    },
  ];
  const visible = git ? commands : commands.filter((c) => !GIT_COMMANDS.has(c.id));
  return visible.map((c) => (c.keys ? { ...c, keys: platformKeys(c.keys) } : c));
}

export type CommandHit = { command: Command; positions: number[] };

/** Commands whose label or keywords hold every word of the query (any case), with label match positions. */
export function filterCommandsWithMatch(commands: Command[], query: string): CommandHit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return commands.map((command) => ({ command, positions: [] }));
  const out: CommandHit[] = [];
  for (const command of commands) {
    const labelLower = command.label.toLowerCase();
    const hay = `${labelLower} ${(command.keywords ?? "").toLowerCase()}`;
    if (!words.every((w) => hay.includes(w))) continue;
    const pos = new Set<number>();
    for (const w of words) {
      const idx = labelLower.indexOf(w);
      if (idx >= 0) {
        for (let i = idx; i < idx + w.length; i++) pos.add(i);
      }
    }
    out.push({ command, positions: [...pos].sort((a, b) => a - b) });
  }
  return out;
}

/** Commands whose label or keywords hold every word of the query (any case). */
export function filterCommands(commands: Command[], query: string) {
  return filterCommandsWithMatch(commands, query).map((h) => h.command);
}
