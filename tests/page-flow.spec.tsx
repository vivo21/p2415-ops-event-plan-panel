/**
 * 页面主流程：表单 → 生成中 → 结果，以及「待确认」「超时」「失败」三态。
 *
 * 这一层只证明「页面把接口的话如实显示出来」：裁决与契约在
 * domain-plan.spec / mock-api.spec / ac2-polling.spec 里各自锁住，这里管接线。
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventPlanPage } from "../src/pages/ops/eventplan/EventPlanPage";
import {
  ApiError,
  EventPlanApi,
  FAILURE_MESSAGE,
  REWRITE_NEEDS_INSTRUCTION
} from "../src/mock/eventPlanApi";
import {
  AI_DRAFT_BANNER,
  GENERATE_BUTTON,
  GO_REVIEW_BUTTON,
  MISSING_HINT,
  REWRITE_BUTTON,
  TIMEOUT_MESSAGE
} from "../src/pages/ops/eventplan/copy";
import { FORM_FIELD_IDS, reviewPathFor } from "../src/domain/plan";
import { missingMarkBelongsToField, missingMarkCount } from "../src/pages/ops/eventplan/PlanForm";
import { goReviewPathCount, rewriteSubmitPathCount } from "../src/pages/ops/eventplan/EventPlanPage";

function fullForm() {
  return {
    topic: "产业资源对接会 · 智能制造专场",
    activity_type: "资源对接",
    objective: "促成意向签约",
    audience: "会员企业负责人",
    expected_attendance: "80",
    start_at: "2026-12-18T14:00:00+08:00",
    venue: "三层路演厅",
    guests: "行业顾问 2 位",
    constraints: "预算不超过 3 万元"
  };
}

/** 把 Select 的选项点开并选中，走的是真实点击路径（探针确认过 jsdom 可用）。 */
async function pickOption(wrapTestId: string, label: string) {
  const wrap = document.querySelector<HTMLElement>(`[data-testid='${wrapTestId}']`);
  if (!wrap) throw new Error(`找不到 ${wrapTestId}`);
  const trigger = wrap.querySelector(".t-select__wrap") ?? wrap.firstElementChild;
  await act(async () => {
    fireEvent.click(trigger as Element);
  });
  const option = Array.from(document.querySelectorAll<HTMLElement>(".t-select-option")).find((n) =>
    n.textContent?.includes(label)
  );
  if (!option) throw new Error(`选项「${label}」没出现`);
  await act(async () => {
    fireEvent.click(option);
  });
}

function typeInto(wrapTestId: string, value: string) {
  const wrap = document.querySelector<HTMLElement>(`[data-testid='${wrapTestId}']`);
  if (!wrap) throw new Error(`找不到 ${wrapTestId}`);
  const input = wrap.querySelector("input");
  if (!input) throw new Error(`${wrapTestId} 里没有 input`);
  fireEvent.change(input, { target: { value } });
}

/**
 * 把九项全部填上值，并在填完的当下自检。
 *
 * 填表只有一个入口，且必须自检：`activity_type` 是 TDesign 的 Select，对它内层的
 * input 派发 change 并不会触发 onChange（Select 的取值靠点选项）。早前每个用例各自
 * 手写一遍「找 input 然后 change」的循环，「类型」这一项其实一直是空的，任务根本没
 * 被创建；结果态、超时态、分节重写、去复核于是全都以「等不到预览」的形态失败，
 * 看不出真正缺的是哪个字段。自检把这种静默级联变成一条精确的报错。
 */
async function fillFullForm() {
  const values = fullForm();
  for (const id of FORM_FIELD_IDS) {
    if (id === "activity_type") {
      // Select 走真实点击路径：点开面板再选项。
      await pickOption(`control-${id}`, values.activity_type);
      continue;
    }
    if (id === "start_at") {
      // DatePicker 的提交路径是「键入 + 回车」（allowInput 打开输入）：
      // 只派发 change 不会触发它的 onChange，值进不了组件 state。
      const input = document.querySelector(`[data-testid='control-start_at'] input`)!;
      await act(async () => {
        fireEvent.change(input, { target: { value: "2026-12-18 14:00" } });
      });
      await act(async () => {
        fireEvent.keyDown(input, { key: "Enter", keyCode: 13 });
      });
      continue;
    }
    await act(async () => {
      typeInto(`control-${id}`, values[id]);
    });
  }
  const stillEmpty = FORM_FIELD_IDS.filter((id) => {
    // 九项的当前值都在内层 input 的 value 上——Select 也一样：TDesign 把选中值写进
    // 它那个 readonly input 的 value 属性，而不是渲染成文本节点（实测 textContent 为空）。
    const wrap = document.querySelector(`[data-testid='control-${id}']`);
    const input = wrap?.querySelector("input") as HTMLInputElement | null;
    return !input || input.value === "";
  });
  if (stillEmpty.length > 0) {
    throw new Error(`以下字段没真正填上值：${stillEmpty.join("、")}`);
  }
}

async function clickGenerate() {
  await act(async () => {
    fireEvent.click(screen.getByTestId("generate-btn"));
  });
}

async function chooseScenario(name: "success" | "failed" | "never_finishes") {
  const label = document.querySelector<HTMLElement>(`[data-testid='scenario-${name}']`);
  const radio = label?.querySelector("input[type=radio]");
  if (!radio) throw new Error(`找不到场景 ${name}`);
  await act(async () => {
    fireEvent.click(radio);
  });
}

describe("顶部固定提示（正文原句）", () => {
  /**
   * 每个状态各渲染一次，并在离开时 unmount。
   *
   * 同一个用例里连着 render 而不卸载，前一个页面会留在 document.body 里：
   * `document.querySelector` 会命中残留的那一个，断言看着「通过」其实读的是别的
   * 状态。四种状态要在同一页里连续走到，得先让上一态退出（生成中的任务也不会
   * 自己结束），代价比留下一堆幽灵页面小得多。
   */
  function renderPage(api: EventPlanApi, onNavigate?: (href: string) => void) {
    const utils = render(<EventPlanPage api={api} onNavigate={onNavigate} devScenarioPicker />);
    return { ...utils, banner: () => document.querySelector("[data-testid='ai-banner']")?.textContent };
  }

  it("表单态：提示在场，生成按钮文案逐字", () => {
    const { banner, unmount } = renderPage(new EventPlanApi(0));
    expect(banner()).toBe(AI_DRAFT_BANNER);
    expect(screen.getByTestId("generate-btn").textContent).toBe(GENERATE_BUTTON);
    unmount();
  });

  it("生成中：提示仍在场", async () => {
    const { banner, unmount } = renderPage(new EventPlanApi(0));
    await fillFullForm();
    await chooseScenario("never_finishes");
    await clickGenerate();
    await waitFor(() => expect(document.querySelector("[data-testid='job-progress']")).toBeTruthy());
    expect(banner()).toBe(AI_DRAFT_BANNER);
    unmount();
  });

  it("失败态：提示仍在场", async () => {
    const { banner, unmount } = renderPage(new EventPlanApi(0));
    await fillFullForm();
    await chooseScenario("failed");
    await clickGenerate();
    await waitFor(() => expect(document.querySelector("[data-testid='failure-alert']")).toBeTruthy(), {
      timeout: 8000
    });
    expect(banner()).toBe(AI_DRAFT_BANNER);
    unmount();
  });

  it("结果态：提示仍在场", async () => {
    const { banner, unmount } = renderPage(new EventPlanApi(0));
    await fillFullForm();
    await chooseScenario("success");
    await clickGenerate();
    await waitFor(() => expect(document.querySelector("[data-testid='preview']")).toBeTruthy(), {
      timeout: 8000
    });
    expect(banner()).toBe(AI_DRAFT_BANNER);
    unmount();
  });
});

describe("待确认提示（正文：missing_fields 返回后在对应控件旁显示）", () => {
  it("空表单点生成：九项全部标记，且每项的标记都在自己字段容器里", async () => {
    const api = new EventPlanApi(0);
    render(<EventPlanPage api={api} devScenarioPicker />);
    await clickGenerate();

    await waitFor(() => expect(missingMarkCount(document.body)).toBe(FORM_FIELD_IDS.length));
    for (const id of FORM_FIELD_IDS) {
      const mark = document.querySelector(`[data-testid='missing-${id}']`);
      expect(mark, `${id} 没有「${MISSING_HINT}」`).not.toBeNull();
      expect(mark!.textContent).toBe(MISSING_HINT);
      expect(missingMarkBelongsToField(document.body, id), `${id} 的标记不在字段容器里`).toBe(true);
    }
  });

  it("缺字段时不建任务也不轮询（界面没有「生成中」）", async () => {
    const api = new EventPlanApi(0);
    const spy = vi.spyOn(api, "getJob");
    render(<EventPlanPage api={api} devScenarioPicker />);
    await clickGenerate();
    await waitFor(() => expect(missingMarkCount(document.body)).toBeGreaterThan(0));
    expect(document.querySelector("[data-testid='job-progress']")).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it("时间项能手输：输入框不是只读（allowInput 没开的话用户根本打不进字）", async () => {
    // TDesign DatePicker 默认 allowInput=false，渲染出来的 input 是 readonly。
    // 在 jsdom 里 fireEvent.change 连 readonly 的 input 都能写进值，所以「填进去」
    // 类用例看不出差别——只有直接断言 readOnly 才能钉住这一点。
    render(<EventPlanPage api={new EventPlanApi(0)} devScenarioPicker />);
    const input = document.querySelector(
      "[data-testid='control-start_at'] input"
    ) as HTMLInputElement;
    expect(input, "找不到开始时间的输入框").toBeTruthy();
    expect(input.readOnly, "开始时间输入框是只读的：无法手输日期时间").toBe(false);
  });

  it("时间项手输走「键入 + 回车」才会提交到组件状态", async () => {
    // 上一例钉住「能不能打」，这一例钉住「打了算不算」：只 change 不回车，
    // 组件状态里没有值，点生成时该项仍会被标成待确认。
    const api = new EventPlanApi(0);
    render(<EventPlanPage api={api} devScenarioPicker />);
    const input = document.querySelector("[data-testid='control-start_at'] input") as HTMLInputElement;
    await act(async () => {
      fireEvent.change(input, { target: { value: "2026-12-18 14:00" } });
    });
    await clickGenerate();
    await waitFor(() => expect(document.querySelector("[data-testid='missing-start_at']")).toBeTruthy());
  });

  it("填全后再生成：标记清零并进入生成中", async () => {
    const api = new EventPlanApi(0);
    render(<EventPlanPage api={api} devScenarioPicker />);
    await clickGenerate();
    await waitFor(() => expect(missingMarkCount(document.body)).toBe(FORM_FIELD_IDS.length));

    await fillFullForm();
    await clickGenerate();
    await waitFor(() => expect(document.querySelector("[data-testid='job-progress']")).toBeTruthy());
    expect(missingMarkCount(document.body)).toBe(0);
  });
});

describe("结果态（AC1 的截图口径：5 张章节卡片 + 顶部提示）", () => {
  it("生成成功后出现 5 张章节卡片，标题逐字对工单", async () => {
    const api = new EventPlanApi(0);
    render(<EventPlanPage api={api} devScenarioPicker />);
    await fillFullForm();
    await chooseScenario("success");
    await clickGenerate();

    await waitFor(() => expect(document.querySelector("[data-testid='preview']")).toBeTruthy(), {
      timeout: 5000
    });
    const cards = document.querySelectorAll("[data-testid^='section-']");
    expect(cards).toHaveLength(5);
    expect([...cards].map((c) => c.querySelector(".section-card__title")?.textContent)).toEqual([
      "议程表格",
      "分工列表",
      "物料清单",
      "宣传节奏时间轴",
      "风险预案"
    ]);
    // 每章都有「重写本节」入口。计数用专用属性而不是 testid 前缀：弹窗自己的
    // rewrite-modal / rewrite-submit 等也带 rewrite- 前缀，前缀计数会多算。
    const entries = document.querySelectorAll("[data-rewrite-entry='true']");
    expect(entries).toHaveLength(5);
    for (const btn of Array.from(entries)) {
      expect(btn.textContent).toContain(REWRITE_BUTTON);
    }
  });

  it("每章都不是空的：正文点名的五章都要有行", async () => {
    const api = new EventPlanApi(0);
    render(<EventPlanPage api={api} devScenarioPicker />);
    await fillFullForm();
    await chooseScenario("success");
    await clickGenerate();
    await waitFor(() => expect(document.querySelector("[data-testid='preview']")).toBeTruthy(), {
      timeout: 5000
    });
    for (const section of ["agenda", "staffing", "materials", "promo_timeline", "risk_plan"]) {
      const rows = document.querySelectorAll(`[data-testid^='row-${section}-']`);
      expect(rows.length, `${section} 章节没有行`).toBeGreaterThan(0);
    }
  });
});

describe("失败态（正文：显示接口返回的中文提示）", () => {
  it("失败提示就是接口原文，不是页面自造", async () => {
    const api = new EventPlanApi(0);
    render(<EventPlanPage api={api} devScenarioPicker />);
    await fillFullForm();
    await chooseScenario("failed");
    await clickGenerate();

    await waitFor(
      () => {
        const alert = document.querySelector("[data-testid='failure-alert']");
        expect(alert).toBeTruthy();
        expect(alert!.textContent).toContain(FAILURE_MESSAGE);
      },
      { timeout: 5000 }
    );
    expect(document.querySelector("[data-testid='failure-alert']")!.getAttribute("data-from-api")).toBe(
      "true"
    );
    // 失败态不该出现草稿预览。
    expect(document.querySelector("[data-testid='preview']")).toBeNull();
  });
});

describe("超时态（正文原句 + 停止轮询）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function fillAndGenerate() {
    await fillFullForm();
    await chooseScenario("never_finishes");
    await clickGenerate();
  }

  it("第 45 次后显示正文原句，并且不再有第 46 次请求", async () => {
    const api = new EventPlanApi(0);
    const spy = vi.spyOn(api, "getJob");
    render(<EventPlanPage api={api} devScenarioPicker />);
    await fillAndGenerate();

    for (let i = 0; i < 50; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      if (document.querySelector("[data-testid='timeout-alert']")) break;
    }

    const alert = document.querySelector("[data-testid='timeout-alert']");
    expect(alert, "没有出现超时提示").not.toBeNull();
    expect(alert!.textContent).toContain(TIMEOUT_MESSAGE);
    expect(spy).toHaveBeenCalledTimes(45);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(spy, "超时后仍在轮询").toHaveBeenCalledTimes(45);
  });

  it("超时画面同时给出任务号，供「生成历史」查", async () => {
    const api = new EventPlanApi(0);
    render(<EventPlanPage api={api} devScenarioPicker />);
    await fillAndGenerate();
    for (let i = 0; i < 50; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      if (document.querySelector("[data-testid='timeout-alert']")) break;
    }
    const ref = document.querySelector("[data-testid='timeout-job-ref']");
    expect(ref).not.toBeNull();
    expect(ref!.textContent).toMatch(/任务号 job-\d+/);
  });

  it("超时提示本体没有任何英文词（TDesign 的 close 会把属性值印成按钮文字）", async () => {
    // 真实教训：`close="dismiss"` 渲染成 <div class="t-alert__close">dismiss</div>，
    // 屏幕角落凭空多一个英文词。文案语言是规格不是风格（#2268 就是整单退回在这个上）。
    // 任务号 `job-1001` 是 opaque id（value），允许英文；提示语本身（label）必须全中文。
    const api = new EventPlanApi(0);
    render(<EventPlanPage api={api} devScenarioPicker />);
    await fillAndGenerate();
    for (let i = 0; i < 50; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      if (document.querySelector("[data-testid='timeout-alert']")) break;
    }
    const alert = document.querySelector("[data-testid='timeout-alert']")!;
    const message = alert.querySelector(".t-alert__message")?.textContent ?? "";
    expect(message).toContain(TIMEOUT_MESSAGE);
    expect(message, `超时提示里出现英文词：${message}`).not.toMatch(/[A-Za-z]{2,}/);
    // 关闭按钮不许把属性值印成文字；closeBtn={true} 渲染的是图标按钮。
    const close = alert.querySelector(".t-alert__close");
    if (close) expect(close.textContent, "关闭按钮印出了英文文字").toBe("");
  });

  it("界面自己数出轮询次数（截图与测试同一个证人）", async () => {
    const api = new EventPlanApi(0);
    render(<EventPlanPage api={api} devScenarioPicker />);
    await fillAndGenerate();

    /**
     * 推进定时器直到界面显示到第 n 次。
     *
     * 假定时器下 mock 的 `delay(0)` 也要推进一拍才兑现，所以「点完按钮」和
     * 「第一次查询落地」之间隔着 setTimeout(0) + 微任务，不能假定推进一次就到位。
     * 按显示结果推进，断言才与机器调度无关。
     */
    async function advanceUntilAttempts(n: number) {
      const want = `已查询 ${n}/45 次`;
      for (let i = 0; i < 8; i += 1) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(2000);
        });
        if (document.querySelector("[data-testid='poll-attempts']")?.textContent === want) return true;
      }
      return false;
    }

    expect(await advanceUntilAttempts(1), "第一次查询没有反映到界面上").toBe(true);
    expect(await advanceUntilAttempts(2), "第二次查询没有反映到界面上").toBe(true);

    const interval = document.querySelector("[data-testid='poll-interval']");
    expect(interval!.textContent).toBe("每 2 秒查询一次");
  });
});

describe("生成中的防重与只读", () => {
  it("生成中再点「生成方案」不会开第二个任务", async () => {
    const api = new EventPlanApi(0);
    const created = vi.spyOn(api, "createGenerateJob");
    render(<EventPlanPage api={api} devScenarioPicker />);
    await fillFullForm();
    await chooseScenario("never_finishes");
    await clickGenerate();
    await waitFor(() => expect(document.querySelector("[data-testid='job-progress']")).toBeTruthy());

    const btn = screen.getByTestId("generate-btn") as HTMLButtonElement;
    expect(btn.disabled, "生成中按钮应禁用").toBe(true);
    await act(async () => {
      fireEvent.click(btn);
    });
    expect(created).toHaveBeenCalledTimes(1);
  });

  it("同一拍里连点两次「生成方案」也只建一个任务（禁用态之外的重入锁）", async () => {
    // 按钮 disabled 要等 React 提交后才生效；同一次事件循环里的第二次点击（真实世界里
    // 就是双击 / 按键重复）读到的还是旧闭包，只有同步的重入锁拦得住。
    const api = new EventPlanApi(0);
    const created = vi.spyOn(api, "createGenerateJob");
    render(<EventPlanPage api={api} devScenarioPicker />);
    await fillFullForm();
    await chooseScenario("never_finishes");
    const btn = screen.getByTestId("generate-btn");
    await act(async () => {
      fireEvent.click(btn);
      fireEvent.click(btn);
      fireEvent.click(btn);
    });
    expect(created, "连点建出了多个任务").toHaveBeenCalledTimes(1);
  });

  it("生成中表单控件禁用：需求不会和已提交的任务对不上", async () => {
    const api = new EventPlanApi(0);
    render(<EventPlanPage api={api} devScenarioPicker />);
    await fillFullForm();
    await chooseScenario("never_finishes");
    await clickGenerate();
    await waitFor(() => expect(document.querySelector("[data-testid='job-progress']")).toBeTruthy());
    for (const id of ["topic", "objective", "venue"]) {
      const input = document.querySelector(`[data-testid='control-${id}'] input`) as HTMLInputElement;
      expect(input.disabled, `${id} 在生成中应禁用`).toBe(true);
    }
  });
});

describe("选择已有活动（正文：选已有活动或手动填写）", () => {
  it("选中已有活动后九项都预填，且清掉旧的待确认标记", async () => {
    const api = new EventPlanApi(0);
    render(<EventPlanPage api={api} devScenarioPicker />);
    await clickGenerate();
    await waitFor(() => expect(missingMarkCount(document.body)).toBe(FORM_FIELD_IDS.length));

    await pickOption("activity-select", "产业资源对接会");
    await waitFor(() => expect(missingMarkCount(document.body)).toBe(0));

    const topic = document.querySelector("[data-testid='control-topic'] input") as HTMLInputElement;
    expect(topic.value).toBe("产业资源对接会 · 智能制造专场");
    for (const id of FORM_FIELD_IDS) {
      const wrap = document.querySelector(`[data-testid='control-${id}']`);
      const input = wrap?.querySelector("input");
      if (!input) continue;
      expect(input.value, `${id} 未预填`).not.toBe("");
    }
  });

  it("「手动填写」清空表单，回到逐项填", async () => {
    const api = new EventPlanApi(0);
    render(<EventPlanPage api={api} devScenarioPicker />);
    await pickOption("activity-select", "产业资源对接会");
    await waitFor(() => expect(missingMarkCount(document.body)).toBe(0));
    await act(async () => {
      fireEvent.click(screen.getByTestId("clear-activity"));
    });
    const topic = document.querySelector("[data-testid='control-topic'] input") as HTMLInputElement;
    expect(topic.value).toBe("");
  });
});

describe("分节重写（正文：打开指令输入框调用分节重写接口）", () => {
  async function toResult(api: EventPlanApi) {
    render(<EventPlanPage api={api} devScenarioPicker />);
    await fillFullForm();
    await chooseScenario("success");
    await clickGenerate();
    await waitFor(() => expect(document.querySelector("[data-testid='preview']")).toBeTruthy(), {
      timeout: 5000
    });
  }

  it("点「重写本节」出现指令输入框，未填指令不能提交", async () => {
    const api = new EventPlanApi(0);
    await toResult(api);
    await act(async () => {
      fireEvent.click(document.querySelector("[data-testid='rewrite-agenda']")!);
    });
    expect(document.querySelector("[data-testid='rewrite-modal']")).not.toBeNull();
    const submit = document.querySelector("[data-testid='rewrite-submit']") as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(submit.getAttribute("data-can-submit")).toBe("false");
  });

  it("填了指令才发出重写请求，且请求带该节 id 与指令原文", async () => {
    const api = new EventPlanApi(0);
    const spy = vi.spyOn(api, "rewriteSection");
    await toResult(api);
    await act(async () => {
      fireEvent.click(document.querySelector("[data-testid='rewrite-materials']")!);
    });
    const box = document.getElementById("rewrite-instruction")!;
    await act(async () => {
      fireEvent.change(box, { target: { value: "把物料数量按 80 人准备" } });
    });
    const submit = document.querySelector("[data-testid='rewrite-submit']") as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    await act(async () => {
      fireEvent.click(submit);
    });
    expect(spy).toHaveBeenCalledWith(expect.any(String), "materials", "把物料数量按 80 人准备");
    await waitFor(() => expect(document.querySelector("[data-testid='rewritten-materials']")).toBeTruthy());
  });

  it("接口回 422 时显示它给的中文提示，弹窗不关", async () => {
    const api = new EventPlanApi(0);
    // 这一例测的是「接口给的错误原样显示」，所以必须让接口真的回 422：
    // 按钮 disabled 挡住的是正常路径，挡不住的是接口侧的判定。
    vi.spyOn(api, "rewriteSection").mockRejectedValue(new ApiError(422, REWRITE_NEEDS_INSTRUCTION));
    await toResult(api);
    await act(async () => {
      fireEvent.click(document.querySelector("[data-testid='rewrite-agenda']")!);
    });
    await act(async () => {
      fireEvent.change(document.getElementById("rewrite-instruction")!, {
        target: { value: "随便改一下" }
      });
    });
    await act(async () => {
      fireEvent.click(document.querySelector("[data-testid='rewrite-submit']")!);
    });
    const err = document.querySelector("[data-testid='rewrite-error']");
    expect(err, "接口回 422 却没把它的中文提示显示出来").not.toBeNull();
    expect(err!.textContent).toBe(REWRITE_NEEDS_INSTRUCTION);
    expect(err!.getAttribute("data-api-error")).toBe("true");
    // 出错不关弹窗：用户还能改指令重试。
    expect(document.querySelector("[data-testid='rewrite-modal']")).not.toBeNull();
  });

  it("未填指令时点提交不发请求（按钮 disabled 之外的第二道闸）", async () => {
    const api = new EventPlanApi(0);
    const spy = vi.spyOn(api, "rewriteSection");
    await toResult(api);
    await act(async () => {
      fireEvent.click(document.querySelector("[data-testid='rewrite-agenda']")!);
    });
    const submit = document.querySelector("[data-testid='rewrite-submit']") as HTMLButtonElement;
    // 旁路点击（程序化 click 绕过 disabled 的语义）也必须被组件内部的判定挡住。
    await act(async () => {
      fireEvent.click(submit);
    });
    expect(spy, "空指令仍然发出了重写请求").not.toHaveBeenCalled();
    expect(document.querySelector("[data-testid='rewrite-modal']")).not.toBeNull();
    expect(rewriteSubmitPathCount(document.body)).toBe(1);
  });

  it("取消：关闭弹窗且不发请求", async () => {
    const api = new EventPlanApi(0);
    const spy = vi.spyOn(api, "rewriteSection");
    await toResult(api);
    await act(async () => {
      fireEvent.click(document.querySelector("[data-testid='rewrite-risk_plan']")!);
    });
    await act(async () => {
      fireEvent.click(document.querySelector("[data-testid='rewrite-cancel']")!);
    });
    expect(document.querySelector("[data-testid='rewrite-modal']")).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it("换一节重开弹窗，上一节的指令不残留", async () => {
    const api = new EventPlanApi(0);
    await toResult(api);
    await act(async () => {
      fireEvent.click(document.querySelector("[data-testid='rewrite-agenda']")!);
    });
    await act(async () => {
      fireEvent.change(document.getElementById("rewrite-instruction")!, {
        target: { value: "上一节写的指令" }
      });
    });
    await act(async () => {
      fireEvent.click(document.querySelector("[data-testid='rewrite-cancel']")!);
    });
    await act(async () => {
      fireEvent.click(document.querySelector("[data-testid='rewrite-staffing']")!);
    });
    const box = document.getElementById("rewrite-instruction") as HTMLTextAreaElement;
    expect(box.value).toBe("");
    expect((document.querySelector("[data-testid='rewrite-submit']") as HTMLButtonElement).disabled).toBe(
      true
    );
  });
});

describe("AC4：去复核跳转含 draft_id", () => {
  it("跳转 URL 就是 /workbench/ai-review/<草稿 id>，且只有一个入口", async () => {
    const api = new EventPlanApi(0);
    const navigate = vi.fn();
    render(<EventPlanPage api={api} onNavigate={navigate} devScenarioPicker />);
    await fillFullForm();
    await chooseScenario("success");
    await clickGenerate();
    await waitFor(() => expect(document.querySelector("[data-testid='preview']")).toBeTruthy(), {
      timeout: 5000
    });

    expect(goReviewPathCount(document.body)).toBe(1);
    const btn = screen.getByTestId("go-review-btn");
    expect(btn.textContent).toContain(GO_REVIEW_BUTTON);

    const draftId = document.querySelector("[data-testid='draft-id']")!.textContent!;
    expect(draftId).toMatch(/^draft-\d+$/);

    await act(async () => {
      fireEvent.click(btn);
    });
    expect(navigate).toHaveBeenCalledTimes(1);
    const href = navigate.mock.calls[0][0];
    expect(href).toBe(reviewPathFor(draftId));
    // AC4 的字面要求：URL 含 draft_id。
    expect(href).toContain(draftId);
    expect(href.startsWith("/workbench/ai-review/")).toBe(true);
  });

  it("没生成出草稿时不提供「去复核」入口（跳过去只会 404）", async () => {
    const api = new EventPlanApi(0);
    const navigate = vi.fn();
    render(<EventPlanPage api={api} onNavigate={navigate} devScenarioPicker />);
    expect(goReviewPathCount(document.body)).toBe(0);
  });
});

describe("交付页面上不出现 mock 控制面板", () => {
  /**
   * 正文只要求「用 mock 接口」，没要求把 mock 的开关交给客户。
   * 上一版把「接口行为（mock）」单选组渲染在左下角，十二张截图每张都带着它——
   * 客户打开页面就能把生成切成失败态，还顺手把四个拉丁字母印在了中文界面上。
   * 三态改由 ?scenario= 注入，测试用 devScenarioPicker 打开开关走真实点击。
   */
  it("不给 devScenarioPicker 时，页面上没有任何场景开关", () => {
    render(<EventPlanPage api={new EventPlanApi(0)} />);
    expect(document.querySelector("[data-testid='scenario-picker']")).toBeNull();
    expect(document.querySelectorAll("input[name='scenario']")).toHaveLength(0);
  });

  it("给了 devScenarioPicker 时才有开关（测试与取证的入口还在）", () => {
    render(<EventPlanPage api={new EventPlanApi(0)} devScenarioPicker />);
    expect(document.querySelector("[data-testid='scenario-picker']")).toBeTruthy();
    expect(document.querySelectorAll("input[name='scenario']")).toHaveLength(3);
  });
});
