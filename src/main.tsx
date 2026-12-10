import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "tdesign-react/dist/tdesign.css";
import "./pages/styles/event-plan.css";
import { App } from "./App";

/**
 * 入口。挂载点在 `src/App.tsx`；组件测试直接渲染页面组件并注入自己的 mock，
 * 不经过这个文件。
 *
 * 页面状态由 query 参数 `?scenario=` 选择 mock 行为，截图脚本靠它在同一份构建上
 * 直接进入「生成中 / 失败 / 超时」三态，不必真等 90 秒或干预网络。
 */
const container = document.getElementById("root");
if (!container) throw new Error("missing #root");

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>
);
