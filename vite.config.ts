import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: { port: 2415, strictPort: true },
  preview: { port: 2415, strictPort: true },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["tests/**/*.spec.{ts,tsx}"],
    // TDesign ships CSS through js imports; the CSS pipeline is irrelevant for
    // component assertions, so stub it instead of failing module resolution.
    css: false,
    // 「每 2 秒查询一次」是工单给定的硬节奏，页面没有缩短它的开关，所以走完整
    // 生成流程的用例天然要等 ~4-6 秒（3 次查询 + 每次请求的往返）。默认 5 秒
    // 会把这些用例判成超时，而它们并没有挂。放宽到 20 秒：真挂住的用例仍然会
    // 报，只是不再卡在预算上。
    testTimeout: 20_000,
    hookTimeout: 20_000
  }
});
