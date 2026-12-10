/**
 * mock 接口契约（S5-GW 桩）。
 *
 * 这一层的意义：页面只按契约渲染，所以契约本身必须被证明。换成真接口时，
 * 这些断言就是需要保持不变的对外行为——README 的「对接点」逐条指向这里。
 */
import { describe, expect, it } from "vitest";
import {
  FAILURE_MESSAGE,
  REWRITE_NEEDS_INSTRUCTION,
  SUCCESS_AFTER_POLLS,
  ApiError,
  EventPlanApi
} from "../src/mock/eventPlanApi";
import { FORM_FIELD_IDS } from "../src/domain/plan";

function fullForm() {
  return {
    topic: "产业资源对接会",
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

async function runToDraft(api: EventPlanApi, form = fullForm()) {
  const { job_id } = await api.createGenerateJob(form, "success");
  expect(job_id).not.toBeNull();
  let job = await api.getJob(job_id!);
  let guard = 0;
  while (job.state === "running" || job.state === "queued") {
    job = await api.getJob(job_id!);
    if (++guard > 10) throw new Error("success 脚本没有走到终态");
  }
  return { job, draft: await api.getDraft(job.draft_id!) };
}

describe("已有活动列表（正文：选择已有活动或手动填写）", () => {
  it("至少 2 个已有活动，且每个都带完整的九项预填", async () => {
    const api = new EventPlanApi(0);
    const list = await api.listActivities();
    expect(list.length).toBeGreaterThanOrEqual(2);
    for (const a of list) {
      expect(a.title).toBeTruthy();
      for (const key of FORM_FIELD_IDS) {
        expect(a.form[key], `${a.activity_id}.${key} 预填空着`).toBeTruthy();
      }
    }
  });

  it("返回的是副本：页面改表单不会污染内置数据", async () => {
    const api = new EventPlanApi(0);
    const first = (await api.listActivities())[0];
    first.form.topic = "被改坏了";
    const again = (await api.listActivities())[0];
    expect(again.form.topic).not.toBe("被改坏了");
  });
});

describe("missing_fields（正文：返回后在对应控件旁显示「待确认」）", () => {
  it("字段齐全时回空数组并建任务", async () => {
    const api = new EventPlanApi(0);
    const res = await api.createGenerateJob(fullForm(), "success");
    expect(res.missing_fields).toEqual([]);
    expect(res.job_id).not.toBeNull();
  });

  it("缺哪几项就回报哪几项，且名字是字段的规范 id", async () => {
    const api = new EventPlanApi(0);
    const form = { ...fullForm(), venue: "", guests: "  " };
    const res = await api.createGenerateJob(form, "success");
    expect(res.missing_fields.sort()).toEqual(["guests", "venue"]);
  });

  it("纯空格算缺，预计人数填 0 不算缺", async () => {
    const api = new EventPlanApi(0);
    const res = await api.createGenerateJob(
      { ...fullForm(), objective: "   ", expected_attendance: "0" },
      "success"
    );
    expect(res.missing_fields).toEqual(["objective"]);
  });

  it("缺字段时不建任务：不烧一次网关调用", async () => {
    const api = new EventPlanApi(0);
    const res = await api.createGenerateJob({ ...fullForm(), topic: "" }, "success");
    expect(res.job_id).toBeNull();
    expect(res.missing_fields).toContain("topic");
  });

  it("未知场景回 422，不静默当成功处理", async () => {
    const api = new EventPlanApi(0);
    await expect(
      api.createGenerateJob(fullForm(), "nope" as "success")
    ).rejects.toMatchObject({ status: 422 });
  });
});

describe("getJob 状态推进（正文：每 2 秒一次，最多 45 次）", () => {
  it("success 脚本在 SUCCESS_AFTER_POLLS 次查询后出 draft_id", async () => {
    const api = new EventPlanApi(0);
    const { job_id } = await api.createGenerateJob(fullForm(), "success");
    const states: string[] = [];
    for (let i = 0; i < SUCCESS_AFTER_POLLS; i += 1) {
      const job = await api.getJob(job_id!);
      states.push(job.state);
    }
    expect(states[states.length - 1]).toBe("succeeded");
    expect(states.slice(0, -1).every((s) => s === "running" || s === "queued")).toBe(true);
  });

  it("失败脚本回中文提示，且提示非空可显示", async () => {
    const api = new EventPlanApi(0);
    const { job_id } = await api.createGenerateJob(fullForm(), "failed");
    let job = await api.getJob(job_id!);
    let guard = 0;
    while (job.state !== "failed") {
      job = await api.getJob(job_id!);
      if (++guard > 10) throw new Error("failed 脚本没有走到 failed");
    }
    expect(job.error_message).toBe(FAILURE_MESSAGE);
    expect(job.error_message).toContain("请稍后重试");
    expect(job.draft_id).toBeNull();
  });

  it("never_finishes 脚本查 60 次也不出终态（超时必须由客户端判定）", async () => {
    const api = new EventPlanApi(0);
    const { job_id } = await api.createGenerateJob(fullForm(), "never_finishes");
    let job = await api.getJob(job_id!);
    for (let i = 0; i < 59; i += 1) job = await api.getJob(job_id!);
    expect(job.state).toBe("running");
    expect(job.draft_id).toBeNull();
    expect(job.error_message).toBeNull();
  });

  it("未知任务回 404 而不是空对象", async () => {
    const api = new EventPlanApi(0);
    const err = await api.getJob("job-nope").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(404);
  });

  it("进度百分比单调不减，且不越过 100", async () => {
    const api = new EventPlanApi(0);
    const { job_id } = await api.createGenerateJob(fullForm(), "success");
    const seen: number[] = [];
    for (let i = 0; i < SUCCESS_AFTER_POLLS; i += 1) seen.push((await api.getJob(job_id!)).progress_percent);
    expect(seen.every((v) => v >= 0 && v <= 100)).toBe(true);
    expect(seen.every((v, i) => i === 0 || v >= seen[i - 1])).toBe(true);
    expect(seen[seen.length - 1]).toBe(100);
  });
});

describe("草稿与分节重写（正文：每章节有「重写本节」）", () => {
  it("草稿恰好五个章节，标题与配置一致", async () => {
    const api = new EventPlanApi(0);
    const { draft } = await runToDraft(api);
    expect(draft.sections).toHaveLength(5);
    expect(draft.sections.map((s) => s.title)).toEqual([
      "议程表格",
      "分工列表",
      "物料清单",
      "宣传节奏时间轴",
      "风险预案"
    ]);
  });

  it("草稿的 topic 来自提交表单——结果页能核对「这份草稿来自这次提交」", async () => {
    const api = new EventPlanApi(0);
    const { draft } = await runToDraft(api, { ...fullForm(), topic: "会员开放日 · 政策与融资咨询" });
    expect(draft.topic).toBe("会员开放日 · 政策与融资咨询");
  });

  it("重写要指令：空指令回 422 并带中文提示", async () => {
    const api = new EventPlanApi(0);
    const { draft } = await runToDraft(api);
    const err = await api.rewriteSection(draft.draft_id, "agenda", "   ").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(422);
    expect((err as ApiError).message).toBe(REWRITE_NEEDS_INSTRUCTION);
  });

  it("带指令的重写返回该节并把 rewritten_at 标上", async () => {
    const api = new EventPlanApi(0);
    const { draft } = await runToDraft(api);
    const res = await api.rewriteSection(draft.draft_id, "agenda", "把洽谈环节压缩到 30 分钟");
    expect(res.section.section_id).toBe("agenda");
    expect(res.section.rewritten_at).toBeTruthy();
    // 回传的该节问题列表只含本节的问题。
    expect(res.lint_issues.every((i) => i.section_id === "agenda")).toBe(true);
  });

  it("重写一节不会动到其它章节", async () => {
    const api = new EventPlanApi(0);
    const { draft } = await runToDraft(api);
    await api.rewriteSection(draft.draft_id, "agenda", "换一版议程");
    const after = await api.getDraft(draft.draft_id);
    const others = after.sections.filter((s) => s.section_id !== "agenda");
    expect(others.every((s) => s.rewritten_at === null)).toBe(true);
    // 重写 agenda 也不该把别章节的检查问题带进返回体：页面拿它替换该节的问题，
    // 一旦混进别章节的问题，那些问题会在界面上出现两份。
    expect(draft.lint_issues.length, "内置草稿应有检查问题可对照").toBeGreaterThan(1);
    const agendaIssues = draft.lint_issues.filter((i) => i.section_id === "agenda");
    expect(agendaIssues.length).toBeGreaterThan(0);
    const res = await api.rewriteSection(draft.draft_id, "agenda", "再换一版");
    expect(res.lint_issues).toHaveLength(agendaIssues.length);
    expect(res.lint_issues.map((i) => i.issue_id).sort()).toEqual(
      agendaIssues.map((i) => i.issue_id).sort()
    );
  });

  it("getDraft 对不存在的草稿回 404", async () => {
    const api = new EventPlanApi(0);
    await expect(api.getDraft("draft-nope")).rejects.toMatchObject({ status: 404 });
  });
});

describe("mock 数据合规（【数据与保密】）", () => {
  it("活动与草稿文本里没有客户名称痕迹，也不含真实企业后缀", async () => {
    const api = new EventPlanApi(0);
    const acts = await api.listActivities();
    const { draft } = await runToDraft(api);
    const dump = JSON.stringify({ acts, draft });
    for (const banned of ["有限公司", "股份有限公司", "集团"]) {
      expect(dump, `虚构数据里出现了「${banned}」`).not.toContain(banned);
    }
  });

  it("两个实例的存储互相隔离（测试之间不串数据）", async () => {
    const a = new EventPlanApi(0);
    const b = new EventPlanApi(0);
    const ra = await a.createGenerateJob(fullForm(), "success");
    await expect(b.getJob(ra.job_id!)).rejects.toMatchObject({ status: 404 });
  });
});
