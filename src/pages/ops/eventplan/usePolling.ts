/**
 * 生成任务轮询（正文：每 2 秒一次，最多 45 次；超时提示并停止轮询）。
 *
 * 三个不能省的实现细节：
 *
 * 1. **用链式 setTimeout，不用 setInterval**。setInterval 不管上一次请求回没回，
 *    到点就发；网关慢的时候查询会叠成并发，「最多 45 次」就不再是真的上限。
 *    链式做法是上一次返回后再排下一次，同一时刻最多只有一个在途请求。
 *    代价：轮次间隔按「上一次返回后再等 2 秒」算，45 次的墙上时间略多于 90 秒
 *    （含每次请求自身的往返）。正文的「约 90 秒」是量级描述，硬指标是次数。
 * 2. **generation 令牌**。用户可能在轮询途中改表单重新生成，或组件被卸载。
 *    每次 start 递增令牌；响应回来时令牌不是当前值就丢弃，既不覆盖新任务的状态，
 *    也不会给已卸载的组件 setState。
 * 3. **次数记在 ref 里并同时渲染出去**。界面显示「已查询 N/45 次」，测试和截图
 *    就都有了同一个证人：断言第 45 次之后没有第 46 次，读的是页面自己渲染的数，
 *    不是内部状态的自说自话。
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { Job } from "../../../domain/plan";

/** 正文给定的轮询节奏。导出是为了测试与界面共用同一份数字。 */
export const POLL_INTERVAL_MS = 2000;
export const POLL_MAX_ATTEMPTS = 45;

/** 接口侧的终态；`timeout` 不在其中（它由本 hook 产生）。 */
export function isTerminalJob(job: Job): boolean {
  return job.state === "succeeded" || job.state === "failed";
}

export type PollPhase = "idle" | "polling" | "succeeded" | "failed" | "timeout" | "error";

export interface PollingState {
  phase: PollPhase;
  /** 最近一次查询回来的任务；首轮之前为 null。 */
  job: Job | null;
  /** 已发起的查询次数，含失败的那些。 */
  attempts: number;
  /** 接口抛错时的错误对象（HTTP/网络），用于显示中文提示。 */
  error: unknown;
}

const IDLE: PollingState = { phase: "idle", job: null, attempts: 0, error: null };

export interface UsePollingResult extends PollingState {
  /** 开始轮询某个 job；重复调用会中止上一轮。 */
  start: (jobId: string) => void;
  /** 停止轮询（组件卸载自动调用，也留给「取消生成」用）。 */
  stop: () => void;
}

export function usePolling(
  fetchJob: (jobId: string) => Promise<Job>,
  options: { intervalMs?: number; maxAttempts?: number } = {}
): UsePollingResult {
  const intervalMs = options.intervalMs ?? POLL_INTERVAL_MS;
  const maxAttempts = options.maxAttempts ?? POLL_MAX_ATTEMPTS;

  const [state, setState] = useState<PollingState>(IDLE);

  const generationRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attemptsRef = useRef(0);
  const mountedRef = useRef(true);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const stop = useCallback(() => {
    generationRef.current += 1;
    clearTimer();
  }, [clearTimer]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      // 卸载时作废所有在途与排队中的轮次，这是 React 18 StrictMode 双挂载下
      // 唯一能保证不串状态的办法。
      mountedRef.current = false;
      generationRef.current += 1;
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = null;
    };
  }, []);

  const start = useCallback(
    (jobId: string) => {
      generationRef.current += 1;
      const generation = generationRef.current;
      clearTimer();
      attemptsRef.current = 0;
      setState({ ...IDLE, phase: "polling" });

      const tick = async () => {
        if (!mountedRef.current || generation !== generationRef.current) return;
        attemptsRef.current += 1;
        const attempts = attemptsRef.current;

        let job: Job;
        try {
          job = await fetchJob(jobId);
        } catch (error) {
          if (!mountedRef.current || generation !== generationRef.current) return;
          setState({ phase: "error", job: null, attempts, error });
          return;
        }
        if (!mountedRef.current || generation !== generationRef.current) return;

        if (isTerminalJob(job)) {
          setState({
            phase: job.state === "succeeded" ? "succeeded" : "failed",
            job,
            attempts,
            error: null
          });
          return;
        }

        setState({ phase: "polling", job, attempts, error: null });

        // 预算用完：第 maxAttempts 次查询已经发生，没有第 46 次。
        if (attempts >= maxAttempts) {
          setState({ phase: "timeout", job, attempts, error: null });
          return;
        }
        timerRef.current = setTimeout(tick, intervalMs);
      };

      // 首轮立刻发起：用户刚点下「生成方案」，前两秒不该是空白等待。
      void tick();
    },
    [clearTimer, fetchJob, intervalMs, maxAttempts]
  );

  return { ...state, start, stop };
}
