/**
 * 活动方案面板的领域模型（工单 S5-OPS-012）。
 *
 * 三条会影响验收的建模决定：
 *
 * 1. 章节的列名只有一个来源：`SECTION_COLUMNS`。正文点名了 5 个章节，每章的列
 *    不同，而检查器（linter）的问题要标到**具体字段**上，所以「这一章有哪些列」
 *    必须能被渲染器和检查器同时引用。行数据本身是宽松的 `PlanRow`（id + 列名 →
 *    值），因为接口的返回形状本来就是动态的；类型系统在这一层咬不住列名打错，
 *    所以由测试补上这道闸：逐章断言每行的键集合去掉 id 后**恰好等于**该章的列名
 *    集合。列名写错会在测试里红，而不是在界面上静默少一个标记。
 * 2. 检查器问题（lint issue）绑定到 `section_id + row_id + field`。AC3 要的是
 *    「红 / 黄标记显示在**对应字段**」，只给章节级标记不算满足。
 * 3. 生成任务（job）的终态包含 `timeout`。它不是接口返回的状态，而是**客户端
 *    轮询预算用完**这件事本身；把它放进状态机，UI 层就不需要自己数次数
 *    （见 pages/ops/eventplan/usePolling.ts 与 AC2 的假定时器测试）。
 */

/** 章节 id：正文按这个顺序点名了五章。 */
export const SECTION_IDS = [
  "agenda",
  "staffing",
  "materials",
  "promo_timeline",
  "risk_plan"
] as const;

export type SectionId = (typeof SECTION_IDS)[number];

export const SECTION_TITLES: Record<SectionId, string> = {
  agenda: "议程表格",
  staffing: "分工列表",
  materials: "物料清单",
  promo_timeline: "宣传节奏时间轴",
  risk_plan: "风险预案"
};

/**
 * 各章节的行形状。写成类型别名而不是 interface：只有对象字面量类型才带隐式索引
 * 签名，interface 赋给 `PlanRow` 会缺索引签名而编译失败。
 */
export type AgendaRow = {
  id: string;
  time: string;
  duration_minutes: number;
  item: string;
  owner: string;
};

export type StaffingRow = {
  id: string;
  role: string;
  owner: string;
  backup: string;
  deliverable: string;
};

export type MaterialRow = {
  id: string;
  name: string;
  quantity: number;
  owner: string;
  due_at: string;
};

export type PromoRow = {
  id: string;
  date: string;
  channel: string;
  action: string;
  owner: string;
};

export type RiskRow = {
  id: string;
  risk: string;
  level: string;
  response: string;
  owner: string;
};

/** 每章的可渲染列；检查器的 `field` 只能取这里的键。 */
export const SECTION_COLUMNS: Record<SectionId, readonly string[]> = {
  agenda: ["time", "duration_minutes", "item", "owner"],
  staffing: ["role", "owner", "backup", "deliverable"],
  materials: ["name", "quantity", "owner", "due_at"],
  promo_timeline: ["date", "channel", "action", "owner"],
  risk_plan: ["risk", "level", "response", "owner"]
};

/** 列名 → 中文表头。检查器消息与表头共用一份，避免同一字段两种叫法。 */
export const COLUMN_LABELS: Record<string, string> = {
  time: "时间",
  duration_minutes: "时长（分钟）",
  item: "议程",
  owner: "负责人",
  role: "岗位",
  backup: "备份人",
  deliverable: "交付物",
  name: "物料",
  quantity: "数量",
  due_at: "完成时间",
  date: "日期",
  channel: "渠道",
  action: "动作",
  risk: "风险",
  level: "等级",
  response: "应对措施"
};

/**
 * 行数据。五个章节都按表格渲染（时间轴只是样式差异），单元值是文本或数字。
 *
 * 每章的列名在 SECTION_COLUMNS 里单源声明，检查器的 `field` 只能引用这些键。
 * 具体行接口（AgendaRow 等）留给 mock 构造器用；测试逐章断言
 * 「每行 Object.keys(row) 去掉 id 正好等于该章的列名集合」——列名打错会在测试
 * 里立刻失败，而不是在界面上静默少一个红标。
 */
export interface PlanRow {
  id: string;
  [column: string]: string | number;
}

export interface DraftSection {
  section_id: SectionId;
  title: string;
  /** 表格 / 时间轴两种呈现；只有样式差别，数据形状一致。 */
  kind: "table" | "timeline";
  rows: PlanRow[];
  /** 本节最近一次被重写的时间；从未重写过为 null。 */
  rewritten_at: string | null;
}

/** 检查器级别：error → 红，warning → 黄（正文原话）。 */
export const ISSUE_LEVELS = ["error", "warning"] as const;
export type IssueLevel = (typeof ISSUE_LEVELS)[number];

export const ISSUE_LEVEL_LABELS: Record<IssueLevel, string> = {
  error: "必须处理",
  warning: "建议处理"
};

export interface LintIssue {
  issue_id: string;
  section_id: SectionId;
  /** 空串表示问题挂在整节上，而不是某个字段。 */
  row_id: string;
  field: string;
  level: IssueLevel;
  /** 接口返回的中文说明，界面原样显示。 */
  message: string;
}

export interface Draft {
  draft_id: string;
  topic: string;
  sections: DraftSection[];
  lint_issues: LintIssue[];
  created_at: string;
}

/**
 * 「去复核」的目标路径（正文：跳转 /workbench/ai-review/:draft_id）。
 *
 * 只在这里拼一次。接口不返回这个字段，否则同一个路径会有两个来源，
 * 改了一边而另一边还在跳旧地址时，测试与截图都不会发现。
 */
export function reviewPathFor(draftId: string): string {
  return `/workbench/ai-review/${encodeURIComponent(draftId)}`;
}

/** 生成任务状态。`timeout` 由客户端产生，见文件头第 3 条。 */
export const JOB_STATES = ["queued", "running", "succeeded", "failed", "timeout"] as const;
export type JobState = (typeof JOB_STATES)[number];

/** 接口会回的状态；`timeout` 不在其中。 */
export const SERVER_JOB_STATES = ["queued", "running", "succeeded", "failed"] as const;
export type ServerJobState = (typeof SERVER_JOB_STATES)[number];

/**
 * 界面上显示的状态名。
 *
 * 枚举值是接口的字段值，不是给客户看的文案：直接把 `running` 渲染出去，
 * 屏幕上就会平白多出一个英文词（本单 03 号图就是这么被抓出来的）。
 * 枚举与文案一一对应，缺一项 TypeScript 会报错——新增状态时不会漏翻。
 */
export const JOB_STATE_LABELS: Record<ServerJobState, string> = {
  queued: "排队中",
  running: "生成中",
  succeeded: "已完成",
  failed: "生成失败"
};

export interface Job {
  job_id: string;
  state: ServerJobState;
  progress_percent: number;
  /** state=failed 时接口给的中文提示，界面原样显示。 */
  error_message: string | null;
  draft_id: string | null;
  finished_at: string | null;
}

export const FORM_FIELD_IDS = [
  "topic",
  "activity_type",
  "objective",
  "audience",
  "expected_attendance",
  "start_at",
  "venue",
  "guests",
  "constraints"
] as const;

export type FormFieldId = (typeof FORM_FIELD_IDS)[number];

export const FORM_FIELD_LABELS: Record<FormFieldId, string> = {
  topic: "主题",
  activity_type: "类型",
  objective: "目标",
  audience: "目标人群",
  expected_attendance: "预计人数",
  start_at: "时间",
  venue: "场地",
  guests: "嘉宾",
  constraints: "约束"
};

export interface PlanFormValue {
  topic: string;
  activity_type: string;
  objective: string;
  audience: string;
  /** 空串 = 未填；数字 0 是合法值（预计 0 人 = 内部闭门会），不能当空处理。 */
  expected_attendance: string;
  start_at: string;
  venue: string;
  guests: string;
  constraints: string;
}

export const EMPTY_FORM: PlanFormValue = {
  topic: "",
  activity_type: "",
  objective: "",
  audience: "",
  expected_attendance: "",
  start_at: "",
  venue: "",
  guests: "",
  constraints: ""
};

/** 已有活动（选已有活动时预填表单，正文「选择已有活动或手动填写」）。 */
export interface Activity {
  activity_id: string;
  title: string;
  held_at: string;
  venue: string;
  summary: string;
  form: PlanFormValue;
}

/**
 * 检查器问题落到章节上的查找表。
 *
 * `row_id` 与 `field` 都要匹配才算命中：字段级红标必须有确定的行和列，
 * 一旦放宽成「只要 section 对就染红」，AC3 的截图就失去了证明力。
 */
export function issuesOf(
  issues: readonly LintIssue[],
  sectionId: SectionId,
  rowId: string,
  field: string
): LintIssue[] {
  return issues.filter(
    (i) => i.section_id === sectionId && i.row_id === rowId && i.field === field
  );
}

/** 同一字段上多个问题时的显示级：error 压过 warning。 */
export function dominantLevel(issues: readonly LintIssue[]): IssueLevel | null {
  if (issues.some((i) => i.level === "error")) return "error";
  if (issues.some((i) => i.level === "warning")) return "warning";
  return null;
}

/** 章节级汇总，用于卡片角标与「必须处理」计数。 */
export function countByLevel(issues: readonly LintIssue[]): Record<IssueLevel, number> {
  const out: Record<IssueLevel, number> = { error: 0, warning: 0 };
  for (const i of issues) out[i.level] += 1;
  return out;
}

/**
 * 检查器的问题是否真的落在一个存在的单元格上。
 *
 * 这是给测试用的自检，不参与渲染。一条 `field` 拼错、或 `row_id` 指向已被删掉
 * 的行的问题，在界面上会**静默消失**——标记少一个而没人报错，AC3 的红色标记
 * 就成了空话。所以问题必须要么挂在全节（row_id 与 field 都为空），要么同时命中
 * 存在的行与本章声明的列。
 */
export function misplacedIssues(
  sections: readonly DraftSection[],
  issues: readonly LintIssue[]
): LintIssue[] {
  return issues.filter((issue) => {
    const section = sections.find((s) => s.section_id === issue.section_id);
    if (!section) return true;
    if (issue.row_id === "" && issue.field === "") return false;
    if (!SECTION_COLUMNS[issue.section_id].includes(issue.field)) return true;
    return !section.rows.some((row) => row.id === issue.row_id);
  });
}
