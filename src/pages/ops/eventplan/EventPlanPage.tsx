/**
 * 工作台活动方案面板（工单 S5-OPS-012，路由 /workbench/ops/event-plan）。
 *
 * 页面状态机（`view` 派生自表单阶段 + 轮询阶段，不是自己维护的一套计数）：
 *
 *   表单        —— 还没点生成，或生成被 missing_fields 拦下
 *   生成中      —— 轮询在途，卡片与进度可见，界面显示「已查询 N/45 次」
 *   超时        —— 第 45 次查询仍未出结果：显示正文原句，并给出任务号供事后查询
 *   失败        —— 接口回 failed：显示接口回传的中文提示（不自造文案）
 *   结果        —— 草稿到手：五张章节卡片 + 红黄标记 + 「去复核」
 *
 * 顶部横幅固定存在（正文要求），不受状态影响——任何时刻用户看到的都是
 * 「这是 AI 草稿、系统不会自动对外发送」。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Select, Tag } from "tdesign-react";
import {
  EMPTY_FORM,
  JOB_STATE_LABELS,
  type Activity,
  type Draft,
  type FormFieldId,
  type PlanFormValue,
  type SectionId,
  reviewPathFor,
  type ServerJobState
} from "../../../domain/plan";
import {
  SCENARIOS,
  SCENARIO_LABELS,
  type Scenario
} from "../../../mock/eventPlanApi";
import { PlanForm } from "./PlanForm";
import { RewriteModal, rewriteSubmitPathCount } from "./RewriteModal";
import { SectionPreview } from "./SectionPreview";
import { POLL_INTERVAL_MS, POLL_MAX_ATTEMPTS, usePolling } from "./usePolling";
import {
  AI_DRAFT_BANNER,
  GENERATE_BUTTON,
  GENERATING_TITLE,
  GO_REVIEW_BUTTON,
  TIMEOUT_MESSAGE
} from "./copy";

export type ViewState = "form" | "generating" | "timeout" | "failed" | "result";

const ACTIVITY_TYPES = ["资源对接", "会员活动", "培训", "沙龙", "走访"] as const;

/**
 * 页面用到的接口面（窄接口，而不是直接依赖 EventPlanApi 这个类）。
 * 换成真接口时只需要一个实现这个接口的对象；测试也只需实现用到的那几个方法。
 */
export interface EventPlanApiLike {
  listActivities(): Promise<Activity[]>;
  createGenerateJob(
    form: PlanFormValue,
    scenario: Scenario
  ): Promise<{ job_id: string | null; missing_fields: FormFieldId[] }>;
  getJob(jobId: string): Promise<import("../../../domain/plan").Job>;
  getDraft(draftId: string): Promise<Draft>;
  rewriteSection(
    draftId: string,
    sectionId: SectionId,
    instruction: string
  ): Promise<{ section: import("../../../domain/plan").DraftSection; lint_issues: import("../../../domain/plan").LintIssue[] }>;
}

export interface EventPlanPageProps {
  api: EventPlanApiLike;
  /**
   * 跳转实现。测试注入 spy 断言 URL；生产注入真实导航（本项目不带路由库，
   * 用 location.assign，见 README「对接点」）。
   */
  onNavigate?: (href: string) => void;
  /** 截图脚本用 query 控制初始状态，不必每次重新点界面。 */
  initialScenario?: Scenario;
  /**
   * 是否渲染「接口行为」演示开关。**默认不渲染**。
   *
   * 交付页面上不该有让客户把接口切成失败 / 超时的开关——正文只要求用 mock，
   * 没要求把 mock 的控制面板交出去。三态由 `?scenario=` 或本 prop 注入，
   * 只有组件测试会打开：那里的用例需要先点开关再点生成，走真实点击路径。
   */
  devScenarioPicker?: boolean;
}

export function EventPlanPage({
  api,
  onNavigate,
  initialScenario,
  devScenarioPicker = false
}: EventPlanPageProps) {
  const [activities, setActivities] = useState<Activity[]>([]);
  const [selectedActivityId, setSelectedActivityId] = useState<string>("");
  const [form, setForm] = useState<PlanFormValue>(EMPTY_FORM);
  const [missingFields, setMissingFields] = useState<FormFieldId[]>([]);
  const [scenario, setScenario] = useState<Scenario>(initialScenario ?? "success");

  const [draft, setDraft] = useState<Draft | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // 重入锁：state 要等 React 提交后才生效，同一 tick 里的第二次点击读到的还是
  // 旧闭包值；ref 是同步的，能拦住 dblclick / 连点这类「按钮还没来得及禁用」的重复。
  const busyRef = useRef(false);

  const [rewriteTarget, setRewriteTarget] = useState<SectionId | null>(null);
  const [rewriteError, setRewriteError] = useState<string | null>(null);
  const [rewritingSectionId, setRewritingSectionId] = useState<SectionId | null>(null);

  const fetchJob = useCallback((id: string) => api.getJob(id), [api]);
  const polling = usePolling(fetchJob);

  useEffect(() => {
    let alive = true;
    api
      .listActivities()
      .then((list) => {
        if (alive) setActivities(list);
      })
      .catch(() => {
        // 活动列表取不到不阻断手动填写这条路径。
      });
    return () => {
      alive = false;
    };
  }, [api]);

  const view: ViewState = useMemo<ViewState>(() => {
    if (draft) return "result";
    switch (polling.phase) {
      case "polling":
        return "generating";
      case "timeout":
        return "timeout";
      case "failed":
      case "error":
        return "failed";
      default:
        return "form";
    }
  }, [draft, polling.phase]);

  const generating = view === "generating";

  function pickActivity(activityId: string) {
    const found = activities.find((a) => a.activity_id === activityId);
    setSelectedActivityId(activityId);
    if (found) {
      setForm({ ...found.form });
      // 换了输入来源，上一次的「待确认」提示已经不代表当前表单，必须清掉。
      setMissingFields([]);
    }
  }

  function clearActivity() {
    setSelectedActivityId("");
    setForm(EMPTY_FORM);
    setMissingFields([]);
  }

  async function generate() {
    // 三重防线，缺一不可：
    // - busyRef：同一 tick 内的连点（React 还没提交 disabled，按钮闸还没生效），
    //   闭包里的 submitting / generating 也还是旧值——只有 ref 拦得住。
    // - submitting / generating：跨事件循环的重复提交，配合按钮禁用。
    // - 网关侧对同一表单的任务去重是接口的事，前端不假设它存在。
    if (busyRef.current || submitting || generating) return;
    busyRef.current = true;
    setSubmitting(true);
    setDraft(null);
    setMissingFields([]);
    try {
      const res = await api.createGenerateJob(form, scenario);
      setMissingFields(res.missing_fields);
      if (res.job_id === null) {
        // 字段没填全：不建任务，也不启动轮询。提示已经在控件旁。
        return;
      }
      setJobId(res.job_id);
      polling.start(res.job_id);
    } finally {
      busyRef.current = false;
      setSubmitting(false);
    }
  }

  // 轮询出结果后取草稿。分开两个请求是接口的形状（job 只给 draft_id），
  // 也让「超时 / 失败」这两态不需要 draft 就能成立。
  useEffect(() => {
    if (polling.phase !== "succeeded") return;
    const draftId = polling.job?.draft_id;
    if (!draftId) return;
    let alive = true;
    api
      .getDraft(draftId)
      .then((d) => {
        if (alive) setDraft(d);
      })
      .catch(() => {
        if (alive) setDraft(null);
      });
    return () => {
      alive = false;
    };
  }, [api, polling.phase, polling.job]);

  function goReview() {
    if (!draft) return;
    const href = reviewPathFor(draft.draft_id);
    if (onNavigate) onNavigate(href);
    else window.location.assign(href);
  }

  async function submitRewrite(sectionId: SectionId, instruction: string) {
    if (!draft) return;
    setRewritingSectionId(sectionId);
    setRewriteError(null);
    try {
      const res = await api.rewriteSection(draft.draft_id, sectionId, instruction);
      // 章节内容与该节的问题都以接口回传为准：其它章节的问题原样保留。
      setDraft({
        ...draft,
        sections: draft.sections.map((s) => (s.section_id === res.section.section_id ? res.section : s)),
        lint_issues: [
          ...draft.lint_issues.filter((i) => i.section_id !== sectionId),
          ...res.lint_issues
        ]
      });
      setRewriteTarget(null);
    } catch (error) {
      // 接口回 422 / 404：显示它给的中文提示，不自己编。
      setRewriteError(error instanceof Error ? error.message : "重写失败，请稍后重试");
    } finally {
      setRewritingSectionId(null);
    }
  }

  const progress = polling.job?.progress_percent ?? 0;
  const jobState: ServerJobState | null = polling.job?.state ?? null;

  return (
    <div className="event-plan-page" data-testid="event-plan-page">
      {/* 正文要求页面顶部固定提示。 */}
      <div className="event-plan-page__banner" data-testid="ai-banner" role="status">
        {AI_DRAFT_BANNER}
      </div>

      <div className="event-plan-page__body">
        <div className="event-plan-page__left">
          <div className="event-plan-page__activity">
            {/* TDesign 的 Select 不透传 data-*，测试锚点挂包裹层（与 2379 同一坑）。 */}
            <label className="plan-form__control-label">
              <span className="plan-form__label">选择已有活动</span>
              <span className="plan-form__control" data-testid="activity-select">
                <Select
                  value={selectedActivityId}
                  disabled={generating}
                  options={activities.map((a) => ({ value: a.activity_id, label: a.title }))}
                  onChange={(v: unknown) => pickActivity(String(v ?? ""))}
                />
              </span>
            </label>
          </div>

          <PlanForm
            value={form}
            missingFields={missingFields}
            onChange={setForm}
            activityTypes={ACTIVITY_TYPES}
            onClearActivity={clearActivity}
            disabled={generating}
          />

          <div className="event-plan-page__actions">
          {/* 演示开关只在测试里渲染（devScenarioPicker），交付页面上没有它：
              客户不该有「把生成切成失败态」的按钮。三态靠 ?scenario= 注入。 */}
          {devScenarioPicker ? (
            <div className="event-plan-page__scenario" data-testid="scenario-picker">
              <span className="plan-form__label">接口行为（演示）</span>
              <div className="event-plan-page__scenario-options">
                {SCENARIOS.map((s) => (
                  <label key={s} className="event-plan-page__scenario-option" data-testid={`scenario-${s}`}>
                    <input
                      type="radio"
                      name="scenario"
                      value={s}
                      checked={scenario === s}
                      disabled={generating}
                      onChange={() => setScenario(s)}
                    />
                    {SCENARIO_LABELS[s]}
                  </label>
                ))}
              </div>
            </div>
          ) : null}

            <Button
              tag="button"
              theme="primary"
              size="large"
              block
              disabled={generating || submitting}
              onClick={generate}
              data-testid="generate-btn"
              data-generating={generating ? "true" : "false"}
            >
              {GENERATE_BUTTON}
            </Button>
            {missingFields.length > 0 ? (
              // testid 不能以 `missing-` 开头：字段级「待确认」标记用的正是这个前缀
              // （见 PlanForm.missingMarkCount），撞名会让计数多出一个。
              <p className="event-plan-page__missing-summary" data-testid="missing-count-note">
                有 {missingFields.length} 项待确认，请补全后再生成
              </p>
            ) : null}
          </div>
        </div>

        <div className="event-plan-page__right">
          {view === "generating" ? (
            <div className="job-progress" data-testid="job-progress">
              <h2 className="job-progress__title">{GENERATING_TITLE}</h2>
              <div className="job-progress__bar" data-testid="progress-bar">
                <div className="job-progress__fill" style={{ width: `${progress}%` }} />
              </div>
              <p className="job-progress__line" data-testid="poll-attempts">
                已查询 {polling.attempts}/{POLL_MAX_ATTEMPTS} 次
              </p>
              <p className="job-progress__line" data-testid="poll-interval">
                每 {POLL_INTERVAL_MS / 1000} 秒查询一次
              </p>
              <p className="job-progress__line" data-testid="job-state">
                任务状态：{jobState ? JOB_STATE_LABELS[jobState] : "排队中"}
                {jobId ? `（任务号 ${jobId}）` : ""}
              </p>
            </div>
          ) : null}

          {view === "timeout" ? (
            // Alert 没有 description prop（1.19 的 TdAlertProps 只有 title/message/operation），
            // 任务号放进 message 的下一行。
            <div data-testid="timeout-alert">
              <Alert theme="warning" closeBtn={true} message={TIMEOUT_MESSAGE} />
              {jobId ? (
                <p className="event-plan-page__job-ref" data-testid="timeout-job-ref">
                  任务号 {jobId}，稍后可在生成历史中查看进度。
                </p>
              ) : null}
            </div>
          ) : null}

          {view === "failed" ? (
            <div
              data-testid="failure-alert"
              data-from-api={polling.job?.error_message ? "true" : "false"}
            >
              <Alert
                theme="error"
                closeBtn={true}
                message={polling.job?.error_message ?? "方案生成失败，请稍后重试"}
              />
            </div>
          ) : null}

          {view === "result" && draft ? (
            <div className="preview" data-testid="preview">
              <div className="preview__head">
                <h2 className="preview__topic" data-testid="draft-topic">
                  {draft.topic}
                </h2>
                <Tag theme="warning" variant="light">
                  草稿
                </Tag>
              </div>
              {draft.sections.map((section) => (
                <SectionPreview
                  key={section.section_id}
                  section={section}
                  issues={draft.lint_issues}
                  onRewrite={(sectionId) => {
                    setRewriteError(null);
                    setRewriteTarget(sectionId);
                  }}
                  rewritingSectionId={rewritingSectionId}
                />
              ))}
              <div className="preview__footer">
                <Button tag="button" theme="primary" size="large" onClick={goReview} data-testid="go-review-btn" data-href={reviewPathFor(draft.draft_id)}>
                  {GO_REVIEW_BUTTON}
                </Button>
                <span className="preview__draft-id" data-testid="draft-id">
                  {draft.draft_id}
                </span>
              </div>
            </div>
          ) : null}

          {view === "form" && !draft ? (
            <div className="preview-empty" data-testid="preview-empty">
              填写活动需求后点击「{GENERATE_BUTTON}」，生成的方案会显示在这里。
            </div>
          ) : null}
        </div>
      </div>

      <RewriteModal
        sectionId={rewriteTarget}
        error={rewriteError}
        submitting={rewritingSectionId !== null}
        onCancel={() => {
          setRewriteTarget(null);
          setRewriteError(null);
        }}
        onSubmit={submitRewrite}
      />
    </div>
  );
}

/** 测试用：页面上的「去复核」入口数量（必须恰好 1）。 */
export function goReviewPathCount(root: HTMLElement): number {
  return root.querySelectorAll("[data-testid='go-review-btn']").length;
}

export { rewriteSubmitPathCount };
