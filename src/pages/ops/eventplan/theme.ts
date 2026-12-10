/**
 * 检查器标记的颜色，单一定义源。
 *
 * AC3 的截图证据要按像素核对「对应字段确实被染成红 / 黄」，所以颜色不能只写在
 * CSS 里（脚本读不到），也不能只写在 TS 里（渲染用不到）。这里定义一次，CSS 用
 * 同样的十六进制字面量，测试 `theme-parity` 会把两边对齐——任何一边改了而另一边
 * 没跟上，测试就会红。
 */
export const ISSUE_COLORS = {
  error: {
    bg: "#fbe3e3",
    border: "#d54941",
    text: "#8a1c1c"
  },
  warning: {
    bg: "#fff3d6",
    border: "#e37318",
    text: "#8a5210"
  }
} as const;

/** 未标记单元格的边框色；像素断言靠它证明「只有该染的格子染了」。 */
export const PLAIN_CELL_BORDER = "#dcdcdc";
