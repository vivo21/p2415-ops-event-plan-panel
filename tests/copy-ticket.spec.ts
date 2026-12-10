/**
 * 文案对工单原文（R3：自述必须与事实一致，这里的事实是【本单范围】里的原句）。
 *
 * 其它测试都从 copy.ts 引常量，于是它们只能证明「界面与 copy.ts 一致」，证不了
 * 「copy.ts 与工单一致」——copy.ts 少一个字，全绿。这一例把工单点名的每一句中文
 * **按原文写死在这里**，与 copy.ts 对撞：两边任一处改写都会红。
 *
 * 下面这些字符串是逐字抄自工单的【本单范围】，不要为了过测试去改它们。
 */
import { describe, expect, it } from "vitest";
import {
  AI_DRAFT_BANNER,
  GENERATE_BUTTON,
  GENERATING_TITLE,
  GO_REVIEW_BUTTON,
  MISSING_HINT,
  REWRITE_BUTTON,
  TIMEOUT_MESSAGE,
  rewriteModalTitle
} from "../src/pages/ops/eventplan/copy";
import { FAILURE_MESSAGE, REWRITE_NEEDS_INSTRUCTION } from "../src/mock/eventPlanApi";

describe("工单点名的中文文案逐字一致", () => {
  it("「待确认」——正文：missing_fields 返回后在对应控件旁显示", () => {
    expect(MISSING_HINT).toBe("待确认");
  });

  it("超时提示是正文原句，一个字都不能改", () => {
    expect(TIMEOUT_MESSAGE).toBe("生成较慢，可稍后在生成历史中查看");
  });

  it("章节按钮文案是「重写本节」", () => {
    expect(REWRITE_BUTTON).toBe("重写本节");
  });

  it("底部按钮文案是「去复核」", () => {
    expect(GO_REVIEW_BUTTON).toBe("去复核");
  });

  it("顶部固定提示是正文原句", () => {
    expect(AI_DRAFT_BANNER).toBe("AI 草稿，需复核确认后才能使用，系统不会自动对外发送");
  });

  it("触发按钮文案是「生成方案」", () => {
    expect(GENERATE_BUTTON).toBe("生成方案");
  });

  it("弹窗标题带章节名，且以「重写本节」开头", () => {
    expect(rewriteModalTitle("议程表格")).toBe("重写本节：议程表格");
  });
});

describe("接口回传的中文提示也是中文（正文：失败时显示接口返回的中文提示）", () => {
  it("失败提示为中文且可显示（非空、不是没填过的英文串）", () => {
    expect(FAILURE_MESSAGE.length).toBeGreaterThan(4);
    expect(FAILURE_MESSAGE).toMatch(/[\u4e00-\u9fff]/);
    expect(FAILURE_MESSAGE).not.toMatch(/[A-Za-z]{6,}/);
  });

  it("重写缺指令的提示为中文", () => {
    expect(REWRITE_NEEDS_INSTRUCTION).toMatch(/[\u4e00-\u9fff]/);
    expect(REWRITE_NEEDS_INSTRUCTION).toContain("指令");
  });

  it("生成中标题不含英文", () => {
    expect(GENERATING_TITLE).toBe("方案生成中");
  });
});
