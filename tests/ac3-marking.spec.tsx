/**
 * AC3：检查器问题以红 / 黄标显示在**对应字段**上（组件级）。
 *
 * 这条 AC 的截图只证明「页面上有红有黄」；组件测试要证明的是标记的**落点准确**：
 * 只有被点名的那个格子染色，同行的其它格子、同列的其它行都不受影响。
 * 所以这里断言的是「染色格子的完整集合」，而不只是「存在一个红格」——
 * 前者把扩散和漏标都咬住，后者画在表头上也能过。
 */
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EventPlanPage } from "../src/pages/ops/eventplan/EventPlanPage";
import { EventPlanApi, SUCCESS_AFTER_POLLS } from "../src/mock/eventPlanApi";
import {
  FORM_FIELD_IDS,
  SECTION_COLUMNS,
  type LintIssue,
  type SectionId
} from "../src/domain/plan";
import { cellLevel, markedCells } from "../src/pages/ops/eventplan/SectionPreview";

const VALUES: Record<string, string> = {
  topic: "产业资源对接会 · 智能制造专场",
  activity_type: "资源对接",
  objective: "促成意向签约",
  audience: "会员企业负责人",
  expected_attendance: "80",
  start_at: "2026-12-18 14:00",
  venue: "三层路演厅",
  guests: "行业顾问 2 位",
  constraints: "预算不超过 3 万元"
};

/** 走到结果态。这一层的接线正确性由 page-flow.spec 负责，这里只关心标记落点。 */
async function toResult(api: EventPlanApi) {
  render(<EventPlanPage api={api} devScenarioPicker />);
  for (const id of FORM_FIELD_IDS) {
    if (id === "activity_type") {
      const wrap = document.querySelector(`[data-testid='control-activity_type']`)!;
      await act(async () => {
        fireEvent.click(wrap.querySelector(".t-select__wrap") as Element);
      });
      const opt = Array.from(document.querySelectorAll<HTMLElement>(".t-select-option")).find((n) =>
        n.textContent?.includes(VALUES.activity_type)
      )!;
      await act(async () => {
        fireEvent.click(opt);
      });
      continue;
    }
    const input = document.querySelector(`[data-testid='control-${id}'] input`)!;
    await act(async () => {
      fireEvent.change(input, { target: { value: VALUES[id] } });
    });
    if (id === "start_at") {
      await act(async () => {
        fireEvent.keyDown(input, { key: "Enter", keyCode: 13 });
      });
    }
  }
  await act(async () => {
    fireEvent.click(document.querySelector("[data-testid='scenario-success'] input")!);
  });
  await act(async () => {
    fireEvent.click(document.querySelector("[data-testid='generate-btn']")!);
  });
  // 一次查询 = 一次 2 秒间隔；够到 SUCCESS_AFTER_POLLS 就出草稿。
  for (let i = 0; i < SUCCESS_AFTER_POLLS + 2; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 2600));
    });
    if (document.querySelector("[data-testid='preview']")) break;
  }
  await waitFor(() => expect(document.querySelector("[data-testid='preview']")).toBeTruthy(), {
    timeout: 20_000
  });
}

const key = (section: SectionId, row: string, field: string) => `${section}:${row}:${field}`;

/** mock 检查器给出的字段级问题（与 eventPlanApi.buildIssues 对应）。 */
const EXPECTED_MARKS: { cell: string; level: LintIssue["level"] }[] = [
  { cell: key("promo_timeline", "pr-3", "owner"), level: "error" },
  { cell: key("agenda", "ag-3", "owner"), level: "warning" },
  { cell: key("staffing", "st-3", "backup"), level: "error" }
];

describe("AC3：标记只落在被点名的字段上", () => {
  it("染色格子的集合恰好等于检查器给的字段级问题（既不少也不多）", async () => {
    await toResult(new EventPlanApi(0));
    const marks = markedCells(document.body);
    expect(marks.map((m) => m.cell).sort()).toEqual(EXPECTED_MARKS.map((m) => m.cell).sort());
    for (const m of EXPECTED_MARKS) {
      expect(cellLevel(document.body, m.cell), `${m.cell} 应是 ${m.level}`).toBe(m.level);
    }
  });

  it("error 与 warning 各有落点：红黄两级都在字段上，不是只有章节角标", async () => {
    await toResult(new EventPlanApi(0));
    const marks = markedCells(document.body);
    expect(marks.filter((m) => m.level === "error")).toHaveLength(2);
    expect(marks.filter((m) => m.level === "warning")).toHaveLength(1);
  });

  it("标记不扩散：同行的其它格子、同列的其它行都不染色", async () => {
    await toResult(new EventPlanApi(0));
    // 被点名的格子：promo_timeline / pr-3 / owner。
    const rowSiblings = SECTION_COLUMNS.promo_timeline
      .filter((col) => col !== "owner")
      .map((col) => key("promo_timeline", "pr-3", col));
    for (const cell of rowSiblings) {
      expect(cellLevel(document.body, cell), `${cell} 被连带染色了`).toBe("none");
    }
    // 同列其它行。
    for (const rowId of ["pr-1", "pr-2", "pr-4"]) {
      expect(cellLevel(document.body, key("promo_timeline", rowId, "owner")), `${rowId} 被连带染色`).toBe(
        "none"
      );
    }
    // 同章其它列其它行全都不该有标记。
    for (const cell of document.querySelectorAll<HTMLElement>("[data-cell]")) {
      const k = cell.dataset.cell!;
      const shouldBeMarked = EXPECTED_MARKS.some((m) => m.cell === k);
      expect(cell.dataset.issueLevel !== "none", `${k} 的染色与检查器不符`).toBe(shouldBeMarked);
    }
  });

  it("问题文案显示在被染色的格子里（标记旁边能看见为什么被标）", async () => {
    await toResult(new EventPlanApi(0));
    const cell = document.querySelector<HTMLElement>(`[data-cell='${key("staffing", "st-3", "backup")}']`);
    expect(cell).not.toBeNull();
    expect(cell!.textContent).toContain("洽谈区秩序没有备份人");
  });

  it("整节级问题挂在卡片顶部，不冒充字段级标记", async () => {
    await toResult(new EventPlanApi(0));
    const whole = document.querySelector("[data-testid='whole-issue-iss-4']");
    expect(whole, "整节级问题没有显示出来").not.toBeNull();
    expect(whole!.getAttribute("data-issue-level")).toBe("warning");
    // 它没有对应的 data-cell，所以不会被当成字段级红标计数。
    expect(whole!.hasAttribute("data-cell")).toBe(false);
    expect(document.querySelectorAll("[data-cell]").length).toBeGreaterThan(0);
  });

  it("空值显示成「待补」而不是留白（截图上分得清是没填还是渲染丢了）", async () => {
    await toResult(new EventPlanApi(0));
    const empty = document.querySelector<HTMLElement>(
      "[data-testid='cell-staffing-st-3-backup']"
    );
    expect(empty).not.toBeNull();
    expect(empty!.getAttribute("data-empty")).toBe("true");
    expect(empty!.textContent).toBe("待补");
  });
});
