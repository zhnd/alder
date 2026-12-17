import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { resolveTheme } from "@pierre/diffs";

import {
  CODE_DARK_THEMES,
  CODE_LIGHT_THEMES,
  CODE_THEME_DEFAULTS,
  codeThemesDiffer,
  registerCodeThemes,
  resolveCodeThemePair,
  resolveDarkTheme,
  resolveLightTheme,
} from "./code-themes";

describe("code syntax themes", () => {
  it("resolves saved themes and falls back to defaults for unknown ids", () => {
    assert.deepEqual(resolveCodeThemePair({}), {
      light: CODE_THEME_DEFAULTS.codeThemeLight,
      dark: CODE_THEME_DEFAULTS.codeThemeDark,
    });
    assert.deepEqual(
      resolveCodeThemePair({ codeThemeLight: "vscode-light-modern", codeThemeDark: "vscode-dark-modern" }),
      { light: "vscode-light-modern", dark: "vscode-dark-modern" },
    );
    assert.equal(resolveLightTheme("nonexistent-theme").id, "pierre-light");
    assert.equal(resolveDarkTheme("nonexistent-theme").id, "pierre-dark");
  });

  it("detects when either light or dark theme differs from defaults", () => {
    assert.equal(codeThemesDiffer(CODE_THEME_DEFAULTS), false);
    assert.equal(codeThemesDiffer({ ...CODE_THEME_DEFAULTS, codeThemeLight: "vscode-light-modern" }), true);
    assert.equal(codeThemesDiffer({ ...CODE_THEME_DEFAULTS, codeThemeDark: "tokyo-night" }), true);
  });

  it("resolves every built-in light and dark theme with @pierre/highlights", async () => {
    registerCodeThemes("highlights");
    // idempotent on repeated calls (e.g. Fast Refresh)
    registerCodeThemes("highlights");

    for (const option of [...CODE_LIGHT_THEMES, ...CODE_DARK_THEMES]) {
      const resolved = await resolveTheme(option.id, "highlights");
      assert.equal(resolved.name, option.id, `${option.id}: name should match id`);
      assert.equal(resolved.type, option.appearance, `${option.id}: appearance should match`);
      assert.ok(resolved.zed?.style.syntax, `${option.id}: should define syntax tokens`);
      assert.ok(Object.keys(resolved.zed.style.syntax).length > 10, `${option.id}: should define syntax tokens`);
    }

    const modernDark = await resolveTheme("vscode-dark-modern", "highlights");
    assert.equal(modernDark.bg, "#1f1f1f");
    assert.equal(modernDark.fg, "#cccccc");

    const modernLight = await resolveTheme("vscode-light-modern", "highlights");
    assert.equal(modernLight.bg, "#ffffff");
    assert.equal(modernLight.fg, "#3b3b3b");
  });
});
