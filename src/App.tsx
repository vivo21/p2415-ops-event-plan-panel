/**
 * 页面外壳：把页面挂到路由语义上，并接受截图脚本用的 query 参数。
 *
 * `?scenario=success|failed|never_finishes` 决定 mock 接口的行为，让「失败」
 * 「超时」两种状态可以被截图脚本直接进入，而不必在浏览器里等 90 秒或手工干预
 * 网络。生产上这个参数不影响任何业务判定（它只选 mock 脚本）。
 */
import { useMemo } from "react";
import { EventPlanPage, type EventPlanApiLike } from "./pages/ops/eventplan/EventPlanPage";
import { EventPlanApi, SCENARIOS, type Scenario } from "./mock/eventPlanApi";

function scenarioFromQuery(): Scenario {
  const raw = new URLSearchParams(window.location.search).get("scenario");
  return (SCENARIOS as readonly string[]).includes(raw ?? "") ? (raw as Scenario) : "success";
}

export function App() {
  // mock 的存储必须活过重渲染：每次渲染都新建实例会让在途任务与草稿在下一帧消失，
  // 轮询会突然 404。useMemo 依赖空数组，整页共享一个实例。
  const api = useMemo<EventPlanApiLike>(() => new EventPlanApi(40), []);
  return (
    <div className="app-shell">
      <EventPlanPage api={api} initialScenario={scenarioFromQuery()} />
    </div>
  );
}
