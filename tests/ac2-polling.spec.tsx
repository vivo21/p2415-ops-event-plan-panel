/**
 * AC2：轮询每 2 秒一次、最多 45 次，超时后显示指定文案并停止。
 *
 * 用假定时器（AC2 原文点名 fake timers）。四条不能省的断言：
 *
 * - **没有第 46 次请求**。只断言「显示了超时文案」是不够的——真正的要求是停止
 *   轮询，所以超时后再推 100 秒，请求计数必须还是 45。
 * - **上限是 45 而不是 44**。先在第 44 次后断言仍在 polling，再补一拍才 timeout。
 *   否则「其实只轮询了 40 次」的实现也能通过。
 * - **间隔真是 2 秒**。用「推进 1999ms 不增、补 1ms 才增」卡边界，而不是只断言某个
 *   时刻的计数（那样 1 秒或 4 秒的实现也可能凑对）。
 * - **慢响应不叠加请求**。setInterval 会在响应未回时继续发下一拍，次数上限就不可信；
 *   让 fetch 挂 5 秒，期间推进定时器，在途请求必须始终 ≤ 1。
 */
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "../src/domain/plan";
import {
  POLL_INTERVAL_MS,
  POLL_MAX_ATTEMPTS,
  isTerminalJob,
  usePolling
} from "../src/pages/ops/eventplan/usePolling";

function job(over: Partial<Job>): Job {
  return {
    job_id: "job-1",
    state: "running",
    progress_percent: 50,
    error_message: null,
    draft_id: null,
    finished_at: null,
    ...over
  };
}

/** 把 hook 挂到可受控的组件上，并把 attempts 渲染出来当证人。 */
function Harness({
  fetchJob,
  jobIds = ["job-1"]
}: {
  fetchJob: (id: string) => Promise<Job>;
  jobIds?: string[];
}) {
  const polling = usePolling(fetchJob);
  return (
    <div>
      {jobIds.map((id) => (
        <button key={id} onClick={() => polling.start(id)} data-testid={`kick-${id}`}>
          kick {id}
        </button>
      ))}
      <span data-testid="attempts">{polling.attempts}</span>
      <span data-testid="phase">{polling.phase}</span>
      <span data-testid="job-state">{polling.job?.state ?? "none"}</span>
      <span data-testid="job-id">{polling.job?.job_id ?? "none"}</span>
      <button onClick={() => polling.stop()} data-testid="stop">
        stop
      </button>
    </div>
  );
}

async function tick(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** start() 会立即发起首轮，先让那一拍的 promise 落地再断言。 */
async function kick(id = "job-1") {
  await act(async () => {
    screen.getByTestId(`kick-${id}`).click();
  });
  await tick(0);
}

describe("AC2 轮询节奏与 45 次上限", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("正文数字：45 次 × 2 秒 = 约 90 秒", () => {
    expect(POLL_MAX_ATTEMPTS).toBe(45);
    expect(POLL_INTERVAL_MS).toBe(2000);
    expect(POLL_MAX_ATTEMPTS * (POLL_INTERVAL_MS / 1000)).toBe(90);
  });

  it("首轮立即发起；间隔恰好 2000ms（1999ms 不增，补 1ms 才增）", async () => {
    const calls: string[] = [];
    const fetchJob = vi.fn(async (id: string) => {
      calls.push(id);
      return job({});
    });
    render(<Harness fetchJob={fetchJob} />);
    await kick();
    expect(calls).toHaveLength(1);

    await tick(POLL_INTERVAL_MS - 1);
    expect(calls, "差 1ms 就发了第二次，说明间隔小于 2 秒").toHaveLength(1);

    await tick(1);
    expect(calls, "补到 2000ms 才该发第二次").toHaveLength(2);
  });

  it("第 44 次后仍在轮询；第 45 次后才超时；之后不再有第 46 次", async () => {
    let calls = 0;
    const fetchJob = vi.fn(async () => {
      calls += 1;
      return job({ progress_percent: Math.min(60, calls) });
    });
    render(<Harness fetchJob={fetchJob} />);
    await kick();

    // 43 拍：1（立即）+ 43 = 44 次。这里必须还是 polling。
    for (let i = 0; i < 43; i += 1) await tick(POLL_INTERVAL_MS);
    expect(calls).toBe(44);
    expect(screen.getByTestId("phase").textContent).toBe("polling");

    // 第 45 次查询发生，仍未出结果 → 预算用完。
    await tick(POLL_INTERVAL_MS);
    expect(calls).toBe(POLL_MAX_ATTEMPTS);
    expect(screen.getByTestId("phase").textContent).toBe("timeout");
    expect(Number(screen.getByTestId("attempts").textContent)).toBe(POLL_MAX_ATTEMPTS);

    // 超时之后不能再有请求。推 100 秒（约 50 拍）计数不动。
    await tick(100_000);
    expect(calls, "超时后仍在轮询").toBe(POLL_MAX_ATTEMPTS);
    expect(screen.getByTestId("phase").textContent).toBe("timeout");
  });

  it("慢响应不叠加请求：在途请求始终 ≤ 1，45 次后收敛", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    let calls = 0;
    const fetchJob = vi.fn(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      calls += 1;
      // 网关比轮询间隔还慢：5 秒才回。
      await new Promise<void>((resolve) => setTimeout(resolve, 5000));
      inFlight -= 1;
      return job({});
    });
    render(<Harness fetchJob={fetchJob} />);
    await kick();

    await tick(20_000);
    expect(maxInFlight, "出现了 setInterval 式的叠加并发").toBe(1);
    // 链式实现的代价：慢响应下一轮比 2 秒一拍更慢，这是刻意的取舍。
    expect(calls).toBeLessThan(10);

    // 预算按次数计，不按墙上时间：总会收敛到 timeout。
    for (let i = 0; i < 400 && calls < POLL_MAX_ATTEMPTS; i += 1) await tick(5000);
    expect(calls).toBe(POLL_MAX_ATTEMPTS);
    await tick(10_000);
    expect(screen.getByTestId("phase").textContent).toBe("timeout");
    expect(calls).toBe(POLL_MAX_ATTEMPTS);
  });

  it("接口回 succeeded 就停止轮询，不再发多余请求", async () => {
    let calls = 0;
    const fetchJob = vi.fn(async () => {
      calls += 1;
      return calls < 3
        ? job({})
        : job({ state: "succeeded", progress_percent: 100, draft_id: "draft-9" });
    });
    render(<Harness fetchJob={fetchJob} />);
    await kick();
    await tick(3 * POLL_INTERVAL_MS);
    expect(screen.getByTestId("phase").textContent).toBe("succeeded");
    expect(screen.getByTestId("job-state").textContent).toBe("succeeded");
    const after = calls;
    await tick(60_000);
    expect(calls, "成功之后还在轮询").toBe(after);
  });

  it("接口回 failed 也停止轮询", async () => {
    let calls = 0;
    const fetchJob = vi.fn(async () => {
      calls += 1;
      return calls < 2
        ? job({})
        : job({ state: "failed", error_message: "模型网关暂时不可用，未能完成方案生成，请稍后重试" });
    });
    render(<Harness fetchJob={fetchJob} />);
    await kick();
    await tick(4 * POLL_INTERVAL_MS);
    expect(screen.getByTestId("phase").textContent).toBe("failed");
    const after = calls;
    await tick(60_000);
    expect(calls).toBe(after);
  });

  it("接口抛错（网络/404）不静默：进入 error 态并停止", async () => {
    let calls = 0;
    const fetchJob = vi.fn(async () => {
      calls += 1;
      throw new Error("网关不可达");
    });
    render(<Harness fetchJob={fetchJob} />);
    await kick();
    expect(screen.getByTestId("phase").textContent).toBe("error");
    const after = calls;
    await tick(60_000);
    expect(calls).toBe(after);
  });

  it("卸载后不再发请求（不会给已卸载组件 setState）", async () => {
    let calls = 0;
    const fetchJob = vi.fn(async () => {
      calls += 1;
      return job({});
    });
    const view = render(<Harness fetchJob={fetchJob} />);
    await kick();
    await tick(POLL_INTERVAL_MS);
    const before = calls;
    view.unmount();
    await tick(60_000);
    expect(calls, "卸载后仍在轮询").toBe(before);
  });

  it("重新生成作废上一轮：旧任务的迟到响应不覆盖新任务", async () => {
    const fetchJob = vi.fn(async (id: string) => {
      if (id === "job-1") {
        // 旧任务慢：6 秒后才回，此时新任务早已出结果。
        await new Promise<void>((resolve) => setTimeout(resolve, 6000));
        return job({ job_id: id, state: "failed", error_message: "旧任务失败" });
      }
      return job({ job_id: id, state: "succeeded", draft_id: "draft-new" });
    });
    render(<Harness fetchJob={fetchJob} jobIds={["job-1", "job-2"]} />);
    await kick("job-1");
    await kick("job-2");
    expect(screen.getByTestId("phase").textContent).toBe("succeeded");
    expect(screen.getByTestId("job-id").textContent).toBe("job-2");

    // 放行旧任务的响应：它必须被 generation 令牌丢掉。
    await tick(20_000);
    expect(screen.getByTestId("phase").textContent, "旧任务的响应覆盖了新任务")
      .toBe("succeeded");
    expect(screen.getByTestId("job-id").textContent).toBe("job-2");
    expect(fetchJob).toHaveBeenCalledTimes(2);
  });

  it("stop() 之后不再发请求", async () => {
    let calls = 0;
    const fetchJob = vi.fn(async () => {
      calls += 1;
      return job({});
    });
    render(<Harness fetchJob={fetchJob} />);
    await kick();
    await tick(POLL_INTERVAL_MS);
    const before = calls;
    await act(async () => {
      screen.getByTestId("stop").click();
    });
    await tick(60_000);
    expect(calls).toBe(before);
  });
});

describe("裁决层：什么算终态", () => {
  it("只认接口给的 succeeded / failed", () => {
    expect(isTerminalJob(job({ state: "succeeded" }))).toBe(true);
    expect(isTerminalJob(job({ state: "failed" }))).toBe(true);
    expect(isTerminalJob(job({ state: "running" }))).toBe(false);
    expect(isTerminalJob(job({ state: "queued" }))).toBe(false);
  });
});
