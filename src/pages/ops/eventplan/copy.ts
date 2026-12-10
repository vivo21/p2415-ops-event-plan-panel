/**
 * 页面上所有由工单点名的中文文案，单一定义源。
 *
 * 【交付物】验收第 1 条与正文都按原句核对文案，任何一处改写都会对不上工单，
 * 所以这些串只能在这里写一次；测试直接引这里的常量，截图脚本也读同一份。
 */

/** 正文：missing_fields 返回后在对应控件旁显示的提示。 */
export const MISSING_HINT = "待确认";

/** 正文：轮询超过 45 次后的提示（原句，不可改写）。 */
export const TIMEOUT_MESSAGE = "生成较慢，可稍后在生成历史中查看";

/** 正文：每个章节卡片上的按钮文案。 */
export const REWRITE_BUTTON = "重写本节";

/** 正文：底部跳转按钮文案。 */
export const GO_REVIEW_BUTTON = "去复核";

/** 正文：页面顶部固定提示（原句）。 */
export const AI_DRAFT_BANNER = "AI 草稿，需复核确认后才能使用，系统不会自动对外发送";

/** 正文：触发创建的按钮文案。 */
export const GENERATE_BUTTON = "生成方案";

/** 生成中状态的标题；轮询次数在这里回读，避免界面自述与实测脱节。 */
export const GENERATING_TITLE = "方案生成中";

/** 章节重写弹窗的标题模板。 */
export function rewriteModalTitle(sectionTitle: string): string {
  return `${REWRITE_BUTTON}：${sectionTitle}`;
}
