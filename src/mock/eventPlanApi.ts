/**
 * 活动方案面板的 mock 接口（工单 S5-OPS-012）。
 *
 * 工单【依赖】写明 S5-GW（模型网关与 AI 复核队列）可先用接口桩或 mock，所以
 * 这一层就是那条对接点：换成真接口时只改这个文件，页面侧的调用签名不变。
 * README 里逐条列了对接点与需要替换的地方。
 *
 * 两条为可测性服务的设计：
 *
 * - `getJob` 按**被查询的次数**推进状态，不按墙上时钟。轮询节奏（每 2 秒）是
 *   页面侧的职责（usePolling），生成快慢是接口侧的职责；两者分开后，AC2 的
 *   「45 次后停止」可以用假定时器精确数次数，而不需要伪造 90 秒的真实时间，
 *   也不会因机器快慢产生抖动。
 * - 每个调用都带 `latencyMs` 并由 `delay()` 真等一小段，模拟网络往返。异步
 *   边界必须存在，否则「重复点击生成」「切换活动打断在途请求」这类竞态在测试
 *   里根本不会浮现。
 */

import {
  type Activity,
  type Draft,
  type DraftSection,
  type FormFieldId,
  type Job,
  type LintIssue,
  type PlanFormValue,
  type PlanRow,
  type SectionId,
  SECTION_IDS,
  SECTION_TITLES
} from "../domain/plan";

/** 生成脚本名：一个脚本 = 一种可复现的接口行为。 */
export const SCENARIOS = ["success", "failed", "never_finishes"] as const;
export type Scenario = (typeof SCENARIOS)[number];

export const SCENARIO_LABELS: Record<Scenario, string> = {
  success: "正常完成（约 3 次查询后出结果）",
  failed: "网关报错（返回中文失败提示）",
  never_finishes: "长时间未完成（触发 45 次轮询上限）"
};

/** 失败脚本回传的中文提示：界面原样显示（正文「失败时显示接口返回的中文提示」）。 */
export const FAILURE_MESSAGE = "模型网关暂时不可用，未能完成方案生成，请稍后重试";

/** 章节重写缺指令时接口回传的中文提示。 */
export const REWRITE_NEEDS_INSTRUCTION = "请填写重写指令后再提交";

/** 生成任务出结果前需要被查询几次（success 脚本）。 */
export const SUCCESS_AFTER_POLLS = 3;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 已有活动列表（虚构）。字段齐全，选它以后表单直接预填，
 * 这样「选已有活动」这条路径不依赖任何手工输入就能截图。
 */
const ACTIVITIES: Activity[] = [
  {
    activity_id: "act-2041",
    title: "产业资源对接会 · 智能制造专场",
    held_at: "2026-12-18T14:00:00+08:00",
    venue: "三层路演厅",
    summary: "面向会员企业的资源对接与现场洽谈",
    form: {
      topic: "产业资源对接会 · 智能制造专场",
      activity_type: "资源对接",
      objective: "为会员企业牵线上下游合作方，现场促成意向签约",
      audience: "会员企业负责人、采购与供应链负责人",
      expected_attendance: "80",
      start_at: "2026-12-18T14:00:00+08:00",
      venue: "三层路演厅",
      guests: "行业顾问 2 位、会员企业代表 3 位",
      constraints: "场地 18:00 清场；预算不超过 3 万元"
    }
  },
  {
    activity_id: "act-2055",
    title: "会员开放日 · 政策与融资咨询",
    held_at: "2026-12-26T09:30:00+08:00",
    venue: "一层共享厅",
    summary: "面向新会员的政策解读与融资对接",
    form: {
      topic: "会员开放日 · 政策与融资咨询",
      activity_type: "会员活动",
      objective: "帮助新会员了解会员权益并完成融资需求登记",
      audience: "新入会企业创始人",
      expected_attendance: "45",
      start_at: "2026-12-26T09:30:00+08:00",
      venue: "一层共享厅",
      guests: "合作银行客户经理 2 位",
      constraints: "需准备签到物料；不允许外部媒体拍摄"
    }
  }
];

/**
 * 章节内容（虚构）。
 *
 * 内容是固定的一份，不随表单变化——桩接口的职责是让五种章节和检查器问题**一定
 * 有东西可看**，而不是模拟模型的输出。表单里唯一进入草稿的是主题（见
 * `buildDraft`），这也是结果截图上能核对「这份草稿来自这次提交」的唯一线索，
 * 所以截图脚本会用一个带时间戳的主题去生成。
 */
function buildSections(): DraftSection[] {
  const agendaRows = [
    { id: "ag-1", time: "14:00", duration_minutes: 15, item: "签到与入场引导", owner: "周文瑾" },
    { id: "ag-2", time: "14:15", duration_minutes: 30, item: "开场与会员权益介绍", owner: "李承宇" },
    { id: "ag-3", time: "14:45", duration_minutes: 60, item: "资源对接主题分享", owner: "外部嘉宾" },
    { id: "ag-4", time: "15:45", duration_minutes: 45, item: "分组洽谈与意向登记", owner: "赵珂" },
    { id: "ag-5", time: "16:30", duration_minutes: 30, item: "收尾与后续跟进说明", owner: "李承宇" }
  ];
  const staffingRows = [
    { id: "st-1", role: "现场总协调", owner: "李承宇", backup: "周文瑾", deliverable: "流程串场单" },
    { id: "st-2", role: "签到与引导", owner: "周文瑾", backup: "孙一鸣", deliverable: "签到表" },
    { id: "st-3", role: "洽谈区秩序", owner: "赵珂", backup: "", deliverable: "意向登记表" },
    { id: "st-4", role: "物料与设备", owner: "孙一鸣", backup: "赵珂", deliverable: "设备点检表" }
  ];
  const materialRows = [
    { id: "mt-1", name: "背景板", quantity: 1, owner: "孙一鸣", due_at: "2026-12-16" },
    { id: "mt-2", name: "席卡", quantity: 80, owner: "周文瑾", due_at: "2026-12-17" },
    { id: "mt-3", name: "意向登记表", quantity: 120, owner: "赵珂", due_at: "2026-12-17" },
    { id: "mt-4", name: "指引立牌", quantity: 4, owner: "孙一鸣", due_at: "2026-12-16" }
  ];
  const promoRows = [
    { id: "pr-1", date: "2026-12-08", channel: "会员社群", action: "活动预告与报名链接", owner: "李承宇" },
    { id: "pr-2", date: "2026-12-12", channel: "公众号", action: "嘉宾与议程发布", owner: "周文瑾" },
    { id: "pr-3", date: "2026-12-16", channel: "短信", action: "行前提醒", owner: "" },
    { id: "pr-4", date: "2026-12-19", channel: "公众号", action: "活动回顾", owner: "周文瑾" }
  ];
  const riskRows = [
    { id: "rk-1", risk: "到场人数超过场地容量", level: "高", response: "分批次入场，预留旁听区", owner: "李承宇" },
    { id: "rk-2", risk: "嘉宾临时缺席", level: "中", response: "由行业顾问顶替分享环节", owner: "赵珂" },
    { id: "rk-3", risk: "投影设备故障", level: "中", response: "提前一天点检，备用投影一台", owner: "孙一鸣" }
  ];

  const rowsOf: Record<SectionId, PlanRow[]> = {
    agenda: agendaRows,
    staffing: staffingRows,
    materials: materialRows,
    promo_timeline: promoRows,
    risk_plan: riskRows
  };
  const kindOf: Record<SectionId, DraftSection["kind"]> = {
    agenda: "table",
    staffing: "table",
    materials: "table",
    promo_timeline: "timeline",
    risk_plan: "table"
  };

  return SECTION_IDS.map((sectionId) => ({
    section_id: sectionId,
    title: SECTION_TITLES[sectionId],
    kind: kindOf[sectionId],
    rows: rowsOf[sectionId],
    rewritten_at: null
  }));
}

/**
 * 检查器结果（虚构）。刻意覆盖三种组合，红 / 黄标记才有可核对的样本：
 * error 落在具体字段（AC3 的红色标记）、warning 落在具体字段（黄色标记）、
 * error 落在整节（row_id 空）。
 */
function buildIssues(): LintIssue[] {
  return [
    {
      issue_id: "iss-1",
      section_id: "promo_timeline",
      row_id: "pr-3",
      field: "owner",
      level: "error",
      message: "行前提醒没有负责人，无法确认由谁发送"
    },
    {
      issue_id: "iss-2",
      section_id: "agenda",
      row_id: "ag-3",
      field: "owner",
      level: "warning",
      message: "「外部嘉宾」不是具体负责人，建议落到人名"
    },
    {
      issue_id: "iss-3",
      section_id: "staffing",
      row_id: "st-3",
      field: "backup",
      level: "error",
      message: "洽谈区秩序没有备份人，缺席时无人顶替"
    },
    {
      issue_id: "iss-4",
      section_id: "risk_plan",
      row_id: "",
      field: "",
      level: "warning",
      message: "风险预案缺少场地容量相关的数据来源"
    }
  ];
}

interface JobRecord {
  job: Job;
  scenario: Scenario;
  form: PlanFormValue;
  polls: number;
}

/**
 * 表单里哪些字段还没确认。
 *
 * 不校验格式、只判空：正文说的是 missing_fields 返回后在对应控件旁显示
 * 「待确认」，判定权在接口。空串与纯空格都算缺，预计人数填 0 不算缺。
 */
function detectMissingFields(form: PlanFormValue): FormFieldId[] {
  const out: FormFieldId[] = [];
  (Object.keys(form) as FormFieldId[]).forEach((key) => {
    if (form[key].trim() === "") out.push(key);
  });
  return out;
}

/**
 * mock 接口。每个实例自带独立的 job / draft 存储，测试之间不串数据；
 * 页面用单例（见 EventPlanPage）。
 */
export class EventPlanApi {
  private readonly jobs = new Map<string, JobRecord>();
  private readonly drafts = new Map<string, Draft>();
  private seq = 0;

  constructor(
    private readonly latencyMs = 40,
    /** 生成结果落库后是否附带检查器问题；关掉用于「干净草稿」的对照。 */
    private readonly withIssues = true
  ) {}

  async listActivities(): Promise<Activity[]> {
    await delay(this.latencyMs);
    return ACTIVITIES.map((a) => ({ ...a, form: { ...a.form } }));
  }

  /**
   * 创建生成任务，并回报哪些字段还没确认。
   *
   * 正文只要求「missing_fields 返回后在对应控件旁显示『待确认』」，没有说缺字段
   * 也照样生成。这里选择**缺字段就不建任务**（`job_id` 回 null）：一次生成要占
   * 模型网关的额度，用一份没填全的需求去换一份必然要返工的草稿，对客户端没有
   * 好处。判定权仍在接口侧——页面不自己数必填，只按 `missing_fields` 打标记。
   *
   * 空串与纯空格都算缺；预计人数填 `0` 是合法值（闭门会），不算缺。
   */
  async createGenerateJob(
    form: PlanFormValue,
    scenario: Scenario
  ): Promise<{ job_id: string | null; missing_fields: FormFieldId[] }> {
    await delay(this.latencyMs);
    if (!(SCENARIOS as readonly string[]).includes(scenario)) {
      throw new ApiError(422, "未知的生成场景");
    }
    const missing = detectMissingFields(form);
    if (missing.length > 0) return { job_id: null, missing_fields: missing };

    this.seq += 1;
    const job_id = `job-${1000 + this.seq}`;
    this.jobs.set(job_id, {
      job: {
        job_id,
        state: "queued",
        progress_percent: 0,
        error_message: null,
        draft_id: null,
        finished_at: null
      },
      scenario,
      form: { ...form },
      polls: 0
    });
    return { job_id, missing_fields: [] };
  }

  /**
   * 查询任务。按被查询的次数推进（见文件头），所以同一个 job 被问几次就走到
   * 哪一步，完全确定。
   */
  async getJob(jobId: string): Promise<Job> {
    await delay(this.latencyMs);
    const rec = this.jobs.get(jobId);
    if (!rec) throw new ApiError(404, "生成任务不存在或已过期");
    rec.polls += 1;

    if (rec.scenario === "never_finishes") {
      rec.job.state = "running";
      // 进度缓慢爬升但不归顶：让「生成中」界面有可信的中间态可拍。
      rec.job.progress_percent = Math.min(60, rec.polls * 2);
      return { ...rec.job };
    }

    if (rec.scenario === "failed") {
      if (rec.polls < 2) {
        rec.job.state = "running";
        rec.job.progress_percent = 25;
        return { ...rec.job };
      }
      rec.job.state = "failed";
      rec.job.progress_percent = 25;
      rec.job.error_message = FAILURE_MESSAGE;
      rec.job.finished_at = new Date().toISOString();
      return { ...rec.job };
    }

    if (rec.polls < SUCCESS_AFTER_POLLS) {
      rec.job.state = "running";
      rec.job.progress_percent = Math.round((rec.polls / SUCCESS_AFTER_POLLS) * 80);
      return { ...rec.job };
    }

    const draft = this.buildDraft(rec);
    this.drafts.set(draft.draft_id, draft);
    rec.job.state = "succeeded";
    rec.job.progress_percent = 100;
    rec.job.draft_id = draft.draft_id;
    rec.job.finished_at = new Date().toISOString();
    return { ...rec.job };
  }

  private buildDraft(rec: JobRecord): Draft {
    this.seq += 1;
    const draft_id = `draft-${500 + this.seq}`;
    return {
      draft_id,
      topic: rec.form.topic.trim() || "未命名活动方案",
      sections: buildSections(),
      lint_issues: this.withIssues ? buildIssues() : [],
      created_at: new Date().toISOString()
    };
  }

  async getDraft(draftId: string): Promise<Draft> {
    await delay(this.latencyMs);
    const draft = this.drafts.get(draftId);
    if (!draft) throw new ApiError(404, "草稿不存在，可能已过期");
    return { ...draft, sections: draft.sections.map((s) => ({ ...s })) };
  }

  /**
   * 分节重写。缺指令回 422（中文提示）：正文要求「打开指令输入框调用分节重写
   * 接口」，指令是必填项，所以空指令必须在接口层也拦一道，不能只靠按钮禁用。
   */
  async rewriteSection(
    draftId: string,
    sectionId: SectionId,
    instruction: string
  ): Promise<{ section: DraftSection; lint_issues: LintIssue[] }> {
    await delay(this.latencyMs);
    if (instruction.trim() === "") throw new ApiError(422, REWRITE_NEEDS_INSTRUCTION);
    const draft = this.drafts.get(draftId);
    if (!draft) throw new ApiError(404, "草稿不存在，可能已过期");
    const section = draft.sections.find((s) => s.section_id === sectionId);
    if (!section) throw new ApiError(404, "章节不存在");
    section.rewritten_at = new Date().toISOString();
    return {
      section: { ...section },
      lint_issues: draft.lint_issues.filter((i) => i.section_id === sectionId).map((i) => ({ ...i }))
    };
  }
}
