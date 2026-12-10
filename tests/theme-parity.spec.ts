/**
 * theme.ts 与 event-plan.css 的颜色必须一致。
 *
 * AC3 的截图按像素核对红黄，靠的是 theme.ts 里声明的十六进制；渲染用的却是 CSS
 * 的 class。两边各写一份就有漂移风险：改了 CSS 而 theme.ts 还留着旧值（或反过来），
 * 截图会显示新颜色，而测试拿旧值去比——要么假绿，要么假红。这一例把两边钉在一起：
 * CSS 里每个标记规则的颜色都必须等于 theme.ts 的声明，且 theme.ts 里每个颜色都
 * 真的出现在 CSS 里（没有用了却渲染不出来的死值）。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ISSUE_COLORS, PLAIN_CELL_BORDER } from "../src/pages/ops/eventplan/theme";

const CSS_PATH = join(import.meta.dirname, "..", "src", "pages", "styles", "event-plan.css");
const CSS = readFileSync(CSS_PATH, "utf8");

/** 取某个选择器块里某个属性的值。 */
function ruleValue(selector: string, prop: string): string | null {
  // 选择器可能带前缀（如 .a.b），按整行匹配，避免把子串当成命中。
  const lines = CSS.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const head = lines[i].trim();
    if (head !== `${selector} {` && head !== `${selector}{`) continue;
    for (let j = i + 1; j < lines.length; j += 1) {
      const line = lines[j].trim();
      if (line === "}") break;
      if (line.startsWith(`${prop}:`)) {
        return line.slice(prop.length + 1).replace(";", "").trim();
      }
    }
  }
  return null;
}

describe("红黄标记的颜色只有一个来源能被两边同时证明", () => {
  it("CSS 里字段级红 / 黄格子的底色与边框等于 theme.ts", () => {
    expect(ruleValue(".section-card__cell--error", "background")).toBe(ISSUE_COLORS.error.bg);
    expect(ruleValue(".section-card__cell--error", "border-color")).toBe(ISSUE_COLORS.error.border);
    expect(ruleValue(".section-card__cell--warning", "background")).toBe(ISSUE_COLORS.warning.bg);
    expect(ruleValue(".section-card__cell--warning", "border-color")).toBe(ISSUE_COLORS.warning.border);
  });

  it("未标记格子的边框也来自同一份声明", () => {
    const declared = ruleValue(".section-card__cell", "border-color");
    expect(declared, "CSS 没有为普通格子声明边框色").toBe(PLAIN_CELL_BORDER);
  });

  it("theme.ts 里声明的每个颜色都真的出现在 CSS 里（没有渲染不出来的死值）", () => {
    for (const level of ["error", "warning"] as const) {
      for (const hex of Object.values(ISSUE_COLORS[level])) {
        expect(CSS.toLowerCase(), `theme.${level} 的 ${hex} 在 CSS 里找不到`).toContain(
          hex.toLowerCase()
        );
      }
    }
  });

  it("红与黄用的不是同一组颜色（否则截图分不出必须处理与建议处理）", () => {
    expect(ISSUE_COLORS.error.bg).not.toBe(ISSUE_COLORS.warning.bg);
    expect(ISSUE_COLORS.error.border).not.toBe(ISSUE_COLORS.warning.border);
    expect(PLAIN_CELL_BORDER).not.toBe(ISSUE_COLORS.error.bg);
    expect(PLAIN_CELL_BORDER).not.toBe(ISSUE_COLORS.warning.bg);
  });
});
