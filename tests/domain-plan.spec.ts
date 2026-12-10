/**
 * 领域模型自证（工单正文点名的清单 + 检查器落点的严格性）。
 *
 * 这一层不看界面，只回答一个问题：界面据以渲染的那份定义，是不是正文说的那份。
 * 章节名、字段名、检查器级别与落点规则都在这里锁住，界面层只需要证明「按它渲染」。
 */
import { describe, expect, it } from "vitest";
import {
  COLUMN_LABELS,
  FORM_FIELD_IDS,
  FORM_FIELD_LABELS,
  ISSUE_LEVELS,
  JOB_STATE_LABELS,
  JOB_STATES,
  SECTION_COLUMNS,
  SECTION_IDS,
  SECTION_TITLES,
  SERVER_JOB_STATES,
  countByLevel,
  dominantLevel,
  issuesOf,
  misplacedIssues,
  reviewPathFor,
  type DraftSection,
  type LintIssue
} from "../src/domain/plan";
import { EventPlanApi } from "../src/mock/eventPlanApi";

/** 正文点名的五个章节名，逐字。 */
const TICKET_SECTION_NAMES = [
  "议程表格",
  "分工列表",
  "物料清单",
  "宣传节奏时间轴",
  "风险预案"
];

/** 正文点名的九个表单字段名，逐字。 */
const TICKET_FIELD_NAMES = [
  "主题",
  "类型",
  "目标",
  "目标人群",
  "预计人数",
  "时间",
  "场地",
  "嘉宾",
  "约束"
];

describe("章节定义（正文点名）", () => {
  it("五个章节、顺序与名称逐字对工单", () => {
    expect(SECTION_IDS).toHaveLength(5);
    expect(SECTION_IDS.map((id) => SECTION_TITLES[id])).toEqual(TICKET_SECTION_NAMES);
  });

  it("每章都有列名，且列名都有中文表头", () => {
    for (const id of SECTION_IDS) {
      const cols = SECTION_COLUMNS[id];
      expect(cols.length).toBeGreaterThan(0);
      for (const col of cols) {
        expect(COLUMN_LABELS[col], `${id}.${col} 缺中文表头`).toBeTruthy();
      }
    }
  });

  it("列名不重复：同一章不能出现两列同名", () => {
    for (const id of SECTION_IDS) {
      const cols = SECTION_COLUMNS[id];
      expect(new Set(cols).size).toBe(cols.length);
    }
  });
});

describe("表单字段定义（正文点名）", () => {
  it("九个字段、标签逐字对工单", () => {
    expect(FORM_FIELD_IDS).toHaveLength(9);
    expect(FORM_FIELD_IDS.map((id) => FORM_FIELD_LABELS[id])).toEqual(TICKET_FIELD_NAMES);
  });

  it("「预计人数」是 4 个字而不是「人数」——正文用词要原样", () => {
    expect(FORM_FIELD_LABELS.expected_attendance).toBe("预计人数");
  });
});

describe("行数据与列名一致（检查器落点的前提）", () => {
  it("mock 草稿里每一行的键集合去掉 id 后恰好等于该章声明的列名", async () => {
    const api = new EventPlanApi(0);
    const { job_id } = await api.createGenerateJob(fullForm(), "success");
    expect(job_id).not.toBeNull();
    // success 脚本要查 3 次才出结果。
    let job = await api.getJob(job_id!);
    while (job.state !== "succeeded") job = await api.getJob(job_id!);
    const draft = await api.getDraft(job.draft_id!);

    expect(draft.sections.map((s) => s.section_id)).toEqual([...SECTION_IDS]);
    for (const section of draft.sections) {
      const cols = SECTION_COLUMNS[section.section_id];
      expect(section.rows.length, `${section.section_id} 章节为空`).toBeGreaterThan(0);
      for (const row of section.rows) {
        const keys = Object.keys(row).filter((k) => k !== "id");
        // 排序后比较：多一列、少一列、列名打错，都在这里红，而不是界面上静默少标记。
        expect(keys.sort(), `${section.section_id}/${row.id}`).toEqual([...cols].sort());
      }
    }
  });

  it("检查器的每条问题都落在存在的单元格上（没有悬空标记）", async () => {
    const api = new EventPlanApi(0);
    const { job_id } = await api.createGenerateJob(fullForm(), "success");
    let job = await api.getJob(job_id!);
    while (job.state !== "succeeded") job = await api.getJob(job_id!);
    const draft = await api.getDraft(job.draft_id!);

    // 空列表意味着：每条问题的 section 存在、field 在该章列名里、row_id 在该章行里。
    expect(misplacedIssues(draft.sections, draft.lint_issues)).toEqual([]);
  });

  it("检查器同时覆盖红、黄两级，且都有字段级落点", async () => {
    const api = new EventPlanApi(0);
    const { job_id } = await api.createGenerateJob(fullForm(), "success");
    let job = await api.getJob(job_id!);
    while (job.state !== "succeeded") job = await api.getJob(job_id!);
    const draft = await api.getDraft(job.draft_id!);

    const counts = countByLevel(draft.lint_issues);
    expect(counts.error, "AC3 的红色标记没有样本").toBeGreaterThan(0);
    expect(counts.warning, "黄色标记没有样本").toBeGreaterThan(0);
    for (const level of ISSUE_LEVELS) {
      const fieldLevel = draft.lint_issues.filter((i) => i.level === level && i.field !== "");
      expect(fieldLevel.length, `${level} 需要至少一条字段级问题`).toBeGreaterThan(0);
    }
    // 也留一条整节级问题，证明界面两种挂法都处理了。
    expect(draft.lint_issues.some((i) => i.row_id === "" && i.field === "")).toBe(true);
  });
});

describe("检查器落点判定严格（标记不能扩散）", () => {
  const issue = (over: Partial<LintIssue>): LintIssue => ({
    issue_id: "i1",
    section_id: "agenda",
    row_id: "ag-1",
    field: "owner",
    level: "error",
    message: "缺负责人",
    ...over
  });

  it("section / row / field 三者全对才算命中", () => {
    const list = [issue({})];
    expect(issuesOf(list, "agenda", "ag-1", "owner")).toHaveLength(1);
    expect(issuesOf(list, "staffing", "ag-1", "owner")).toHaveLength(0);
    expect(issuesOf(list, "agenda", "ag-2", "owner")).toHaveLength(0);
    expect(issuesOf(list, "agenda", "ag-1", "item")).toHaveLength(0);
  });

  it("同行不同列、同列不同行都不被连带染色", () => {
    const list = [issue({})];
    // 同行另一列
    expect(issuesOf(list, "agenda", "ag-1", "time")).toHaveLength(0);
    // 同列另一行
    expect(issuesOf(list, "agenda", "ag-9", "owner")).toHaveLength(0);
  });

  it("同格多个问题时 error 压过 warning", () => {
    const list = [issue({ level: "warning" }), issue({ issue_id: "i2", level: "error" })];
    expect(dominantLevel(issuesOf(list, "agenda", "ag-1", "owner"))).toBe("error");
  });

  it("misplacedIssues 能抓出拼错的列名与不存在的行", () => {
    const sections: DraftSection[] = [
      {
        section_id: "agenda",
        title: "议程表格",
        kind: "table",
        rows: [{ id: "ag-1", time: "14:00", duration_minutes: 10, item: "签到", owner: "周文瑾" }],
        rewritten_at: null
      }
    ];
    expect(misplacedIssues(sections, [issue({ field: "ownr" })])).toHaveLength(1);
    expect(misplacedIssues(sections, [issue({ row_id: "nope" })])).toHaveLength(1);
    expect(misplacedIssues(sections, [issue({ section_id: "risk_plan" })])).toHaveLength(1);
    expect(misplacedIssues(sections, [issue({})])).toHaveLength(0);
  });
});

describe("状态机与路径", () => {
  it("timeout 是客户端状态，不属于接口会回的状态", () => {
    expect(JOB_STATES).toContain("timeout");
    expect(SERVER_JOB_STATES).not.toContain("timeout");
    expect([...SERVER_JOB_STATES].every((s) => JOB_STATES.includes(s))).toBe(true);
  });

  it("去复核路径含 draft_id，且 draft_id 被转义", () => {
    expect(reviewPathFor("draft-501")).toBe("/workbench/ai-review/draft-501");
    // 接口若回带斜杠或空格的 id，不转义会拼出错误的路由段。
    expect(reviewPathFor("a b/c")).toBe("/workbench/ai-review/a%20b%2Fc");
  });
});

function fullForm() {
  return {
    topic: "自查用活动",
    activity_type: "资源对接",
    objective: "促成意向签约",
    audience: "会员企业负责人",
    expected_attendance: "60",
    start_at: "2026-12-20T14:00:00+08:00",
    venue: "三层路演厅",
    guests: "行业顾问 1 位",
    constraints: "预算 2 万元"
  };
}

describe("任务状态显示的是中文，不是接口的枚举值", () => {
  /**
   * 03 号截图上一度印着「任务状态：running」——枚举值被直接当文案渲染。
   * 这是「文案语言是规格」里最容易漏的一类：它不在任何中文串里，
   * 扫源码字符串永远扫不到，只有看渲染后的文本才会露出来。
   */
  it("接口的每个状态都有中文名，且不含拉丁字母", () => {
    for (const state of SERVER_JOB_STATES) {
      const label = JOB_STATE_LABELS[state];
      expect(label, `${state} 没有中文名`).toBeTruthy();
      expect(label, `${state} 的中文名里混了拉丁字母`).not.toMatch(/[A-Za-z]/);
    }
    // 多一个键 / 少一个键都要红：新增状态时 TypeScript 会报，运行时再挡一次。
    expect(Object.keys(JOB_STATE_LABELS).sort()).toEqual([...SERVER_JOB_STATES].sort());
  });
});
