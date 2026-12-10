/**
 * Reverse verification (SOP §4.2) for S5-OPS-012 (活动方案面板).
 * "the suite is green" is worthless if the
 * assertions do not bite. This script breaks the implementation one decision at
 * a time and fails when the suite *stays green*, because that means nothing in
 * the tests actually depends on the decision.
 *
 * Each mutation targets a decision this ticket hinges on — the signed-column
 * config rule, the 10-character reason gate, the 409 rollback and its exact
 * wording, the virtual window, the stage-check contract, the mock API's guards.
 * A mutation counts as caught only when a *named* test fails, so something
 * failing for an unrelated reason does not pass it either way.
 *
 * `specs` narrows the run to the files that must react; without it every
 * mutation would pay a full suite run and the signal would be the same.
 *
 * Restore is byte-for-byte from an in-memory backup in a `finally` block, and
 * the script re-runs the suite afterwards to prove the tree is clean again.
 *
 * Run: `npm run mutcheck`
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const VITEST = join(ROOT, "node_modules", "vitest", "vitest.mjs");

/**
 * @type {{ name: string, file: string, from: string, to: string,
 *          expectFail: RegExp, specs: string[] }[]}
 */
const MUTATIONS = [
  // ---- AC2: 每 2 秒一次、最多 45 次、超时停止 ---------------------------
  {
    name: "AC2: 轮询间隔从 2 秒缩到 1 秒（正文节奏被改）",
    file: "src/pages/ops/eventplan/usePolling.ts",
    from: "export const POLL_INTERVAL_MS = 2000;",
    to: "export const POLL_INTERVAL_MS = 1000; // MUTANT",
    expectFail: /正文数字：45 次 × 2 秒 = 约 90 秒|首轮立即发起；间隔恰好 2000ms/,
    specs: ["tests/ac2-polling.spec.tsx"]
  },
  {
    name: "AC2: 上限从 45 次放宽到 60 次",
    file: "src/pages/ops/eventplan/usePolling.ts",
    from: "export const POLL_MAX_ATTEMPTS = 45;",
    to: "export const POLL_MAX_ATTEMPTS = 60; // MUTANT",
    expectFail: /正文数字：45 次 × 2 秒 = 约 90 秒|第 44 次后仍在轮询；第 45 次后才超时|界面自己数出轮询次数|第 45 次后显示正文原句/,
    specs: ["tests/ac2-polling.spec.tsx", "tests/page-flow.spec.tsx"]
  },
  {
    name: "AC2: 到 45 次也不判超时（一直转圈）",
    file: "src/pages/ops/eventplan/usePolling.ts",
    from: "        if (attempts >= maxAttempts) {",
    to: "        if (false) { // MUTANT",
    expectFail: /第 44 次后仍在轮询；第 45 次后才超时|第 45 次后显示正文原句，并且不再有第 46 次请求/,
    specs: ["tests/ac2-polling.spec.tsx", "tests/page-flow.spec.tsx"]
  },
  {
    name: "AC2: 超时后继续排下一次（停不下来）",
    file: "src/pages/ops/eventplan/usePolling.ts",
    from: "        timerRef.current = setTimeout(tick, intervalMs);",
    to: "        timerRef.current = setTimeout(tick, 0); // MUTANT",
    expectFail: /第 44 次后仍在轮询；第 45 次后才超时|第 45 次后显示正文原句，并且不再有第 46 次请求/,
    specs: ["tests/ac2-polling.spec.tsx"]
  },
  {
    // 只改 `mountedRef.current = false` 这一行是**等价变异**：同一段 cleanup 里还有
    // `generationRef += 1` 与 clearTimeout，卸载后排队的 tick 已取消、在途响应令牌不匹配，
    // 行为一点没变，测试自然推不红（上一轮就是这条 MISSED）。要拆就得把三件套一起摘。
    name: "AC2: 卸载后不作废在途轮次",
    file: "src/pages/ops/eventplan/usePolling.ts",
    from:
      "      mountedRef.current = false;\n" +
      "      generationRef.current += 1;\n" +
      "      if (timerRef.current !== null) clearTimeout(timerRef.current);",
    to: "      // MUTANT: 卸载清理的三件套被摘掉",
    expectFail: /卸载后不再发请求（不会给已卸载组件 setState）/,
    specs: ["tests/ac2-polling.spec.tsx"]
  },
  {
    name: "AC2: 重新生成不作废上一轮（旧响应覆盖新任务）",
    file: "src/pages/ops/eventplan/usePolling.ts",
    from: "      const generation = generationRef.current;",
    to: "      const generation = 0; // MUTANT",
    expectFail: /重新生成作废上一轮：旧任务的迟到响应不覆盖新任务/,
    specs: ["tests/ac2-polling.spec.tsx"]
  },
  {
    name: "AC2: 每次轮询重置计数（永远数不到 45）",
    file: "src/pages/ops/eventplan/usePolling.ts",
    from: "      attemptsRef.current = 0;",
    to: "      attemptsRef.current = -1; // MUTANT",
    expectFail: /界面自己数出轮询次数（截图与测试同一个证人）|第 44 次后仍在轮询/,
    specs: ["tests/ac2-polling.spec.tsx", "tests/page-flow.spec.tsx"]
  },
  {
    name: "AC2: 终态判定把 running 也算终态",
    file: "src/pages/ops/eventplan/usePolling.ts",
    from: '  return job.state === "succeeded" || job.state === "failed";',
    to: '  return job.state === "succeeded" || job.state === "failed" || job.state === "running"; // MUTANT',
    expectFail: /只认接口给的 succeeded \/ failed|never_finishes 脚本查 60 次也不出终态|success 脚本在 SUCCESS_AFTER_POLLS 次查询后出 draft_id/,
    specs: ["tests/ac2-polling.spec.tsx", "tests/mock-api.spec.ts"]
  },
  {
    name: "AC2: 超时提示换成别的中文（不是正文原句）",
    file: "src/pages/ops/eventplan/copy.ts",
    from: 'export const TIMEOUT_MESSAGE = "生成较慢，可稍后在生成历史中查看";',
    to: 'export const TIMEOUT_MESSAGE = "生成超时，请稍后重试"; // MUTANT',
    expectFail: /超时提示是正文原句，一个字都不能改/,
    specs: ["tests/copy-ticket.spec.ts"]
  },
  {
    name: "AC2: 界面不显示超时提示（view 落回表单）",
    file: "src/pages/ops/eventplan/EventPlanPage.tsx",
    from: '              <Alert theme="warning" closeBtn={true} message={TIMEOUT_MESSAGE} />',
    to: "              {null /* MUTANT */}",
    expectFail: /没有出现超时提示|超时画面同时给出任务号/,
    specs: ["tests/page-flow.spec.tsx"]
  },
  // ---- AC3: 红 / 黄标记落在对应字段上 ------------------------------------
  {
    name: "AC3: 落点判定不再看 field（整行连带染色）",
    file: "src/domain/plan.ts",
    from: "    (i) => i.section_id === sectionId && i.row_id === rowId && i.field === field",
    to: "    (i) => i.section_id === sectionId && i.row_id === rowId // MUTANT",
    expectFail: /同行不同列、同列不同行都不被连带染色|标记不扩散：同行的其它格子、同列的其它行都不染色|染色格子的集合恰好等于检查器给的字段级问题/,
    specs: ["tests/domain-plan.spec.ts", "tests/ac3-marking.spec.tsx"]
  },
  {
    name: "AC3: 落点判定不再看 row_id（同列整柱染色）",
    file: "src/domain/plan.ts",
    from: "    (i) => i.section_id === sectionId && i.row_id === rowId && i.field === field",
    to: "    (i) => i.section_id === sectionId && i.field === field // MUTANT",
    expectFail: /同行不同列、同列不同行都不被连带染色|标记不扩散：同行的其它格子、同列的其它行都不染色/,
    specs: ["tests/domain-plan.spec.ts", "tests/ac3-marking.spec.tsx"]
  },
  {
    name: "AC3: 红黄同级（error 被降级成 warning）",
    file: "src/domain/plan.ts",
    from: '  if (issues.some((i) => i.level === "error")) return "error";',
    to: '  if (false) return "error"; // MUTANT',
    expectFail: /同格多个问题时 error 压过 warning|error 与 warning 各有落点/,
    specs: ["tests/domain-plan.spec.ts", "tests/ac3-marking.spec.tsx"]
  },
  {
    name: "AC3: 格子不再带染色属性（截图无从核对）",
    file: "src/pages/ops/eventplan/SectionPreview.tsx",
    from: '                    data-issue-level={level ?? "none"}',
    to: "                    /* MUTANT: 属性被删 */",
    expectFail: /染色格子的集合恰好等于检查器给的字段级问题|标记不扩散|检查器的每条问题都落在存在的单元格上/,
    specs: ["tests/ac3-marking.spec.tsx", "tests/domain-plan.spec.ts"]
  },
  {
    name: "AC3: 标记扩散到整章（不看行列）",
    file: "src/pages/ops/eventplan/SectionPreview.tsx",
    from: "                const cellIssues = issuesOf(issues, section.section_id, row.id, col);",
    to: "                const cellIssues = sectionIssues; // MUTANT",
    expectFail: /标记不扩散：同行的其它格子、同列的其它行都不染色|染色格子的集合恰好等于检查器给的字段级问题/,
    specs: ["tests/ac3-marking.spec.tsx"]
  },
  {
    name: "AC3: 红黄用同一组颜色（截图分不出必须处理）",
    file: "src/pages/ops/eventplan/theme.ts",
    from: '    bg: "#fbe3e3",',
    to: '    bg: "#fff3d6", // MUTANT',
    expectFail: /红与黄用的不是同一组颜色|CSS 里字段级红 \/ 黄格子的底色与边框等于 theme\.ts/,
    specs: ["tests/theme-parity.spec.ts"]
  },
  {
    name: "AC3: 章节缺中文表头（标记旁边没有可读列名）",
    file: "src/domain/plan.ts",
    from: '  response: "应对措施"',
    to: "  // MUTANT: 表头被删",
    expectFail: /每章都有列名，且列名都有中文表头/,
    specs: ["tests/domain-plan.spec.ts"]
  },
  {
    name: "AC3: 整节级问题被冒充成字段级标记",
    file: "src/pages/ops/eventplan/SectionPreview.tsx",
    from: "  const wholeSectionIssues = sectionIssues.filter((i) => i.row_id === \"\" && i.field === \"\");",
    to: "  const wholeSectionIssues = []; // MUTANT",
    expectFail: /整节级问题挂在卡片顶部，不冒充字段级标记|检查器同时覆盖红、黄两级/,
    specs: ["tests/ac3-marking.spec.tsx", "tests/domain-plan.spec.ts"]
  },
  {
    name: "AC3: 行多出一列，与声明的列名不符",
    file: "src/mock/eventPlanApi.ts",
    from: '    { id: "st-3", role: "洽谈区秩序", owner: "赵珂", backup: "", deliverable: "意向登记表" },',
    to: '    { id: "st-3", role: "洽谈区秩序", owner: "赵珂", backup: "", deliverable: "意向登记表", extra: "x" }, // MUTANT',
    expectFail: /mock 草稿里每一行的键集合去掉 id 后恰好等于该章声明的列名/,
    specs: ["tests/domain-plan.spec.ts"]
  },
  // ---- AC4: 去复核跳转含 draft_id ---------------------------------------
  {
    name: "AC4: 跳转路径不含 draft_id",
    file: "src/domain/plan.ts",
    from: "  return `/workbench/ai-review/${encodeURIComponent(draftId)}`;",
    to: '  return "/workbench/ai-review"; // MUTANT',
    expectFail: /跳转 URL 就是 \/workbench\/ai-review\/<草稿 id>|去复核路径含 draft_id，且 draft_id 被转义/,
    specs: ["tests/page-flow.spec.tsx", "tests/domain-plan.spec.ts"]
  },
  {
    name: "AC4: 页面不拼路径（接口字段残留两条来源）",
    file: "src/pages/ops/eventplan/EventPlanPage.tsx",
    from: "    const href = reviewPathFor(draft.draft_id);",
    to: '    const href = "/workbench/ai-review/unknown"; // MUTANT',
    expectFail: /跳转 URL 就是 \/workbench\/ai-review\/<草稿 id>/,
    specs: ["tests/page-flow.spec.tsx"]
  },
  {
    name: "AC4: 没有草稿也提供「去复核」入口",
    file: "src/pages/ops/eventplan/EventPlanPage.tsx",
    from: '          {view === "result" && draft ? (',
    to: '          {true ? ( // MUTANT',
    expectFail: /没生成出草稿时不提供「去复核」入口|没生成出草稿时不提供/,
    specs: ["tests/page-flow.spec.tsx"]
  },
  // ---- 正文规格：文案 / 章节 / 表单 / 接线 --------------------------------
  {
    name: "正文: 顶部固定提示被摘掉",
    file: "src/pages/ops/eventplan/EventPlanPage.tsx",
    from: "        {AI_DRAFT_BANNER}",
    to: "        {null /* MUTANT */}",
    expectFail: /表单态：提示在场|生成中：提示仍在场|失败态：提示仍在场|结果态：提示仍在场|顶部固定提示是正文原句/,
    specs: ["tests/page-flow.spec.tsx", "tests/copy-ticket.spec.ts"]
  },
  {
    name: "正文: 顶部提示文案改写（原句被润色）",
    file: "src/pages/ops/eventplan/copy.ts",
    from: 'export const AI_DRAFT_BANNER = "AI 草稿，需复核确认后才能使用，系统不会自动对外发送";',
    to: 'export const AI_DRAFT_BANNER = "AI 生成内容，请自行确认"; // MUTANT',
    expectFail: /顶部固定提示是正文原句/,
    specs: ["tests/copy-ticket.spec.ts"]
  },
  {
    name: "正文: 「重写本节」按钮文案改写",
    file: "src/pages/ops/eventplan/copy.ts",
    from: 'export const REWRITE_BUTTON = "重写本节";',
    to: 'export const REWRITE_BUTTON = "重新生成该节"; // MUTANT',
    expectFail: /章节按钮文案是「重写本节」|每章都不是空的|点「重写本节」出现指令输入框/,
    specs: ["tests/copy-ticket.spec.ts", "tests/page-flow.spec.tsx"]
  },
  {
    name: "正文: 「去复核」按钮文案改写",
    file: "src/pages/ops/eventplan/copy.ts",
    from: 'export const GO_REVIEW_BUTTON = "去复核";',
    to: 'export const GO_REVIEW_BUTTON = "进入复核"; // MUTANT',
    expectFail: /底部按钮文案是「去复核」|跳转 URL 就是/,
    specs: ["tests/copy-ticket.spec.ts", "tests/page-flow.spec.tsx"]
  },
  {
    name: "正文: 「待确认」提示文案改写",
    file: "src/pages/ops/eventplan/copy.ts",
    from: 'export const MISSING_HINT = "待确认";',
    to: 'export const MISSING_HINT = "请填写"; // MUTANT',
    expectFail: /「待确认」——正文：missing_fields 返回后在对应控件旁显示|空表单点生成：九项全部标记/,
    specs: ["tests/copy-ticket.spec.ts", "tests/page-flow.spec.tsx"]
  },
  {
    name: "正文: 控件旁不再显示「待确认」（只剩汇总）",
    file: "src/pages/ops/eventplan/PlanForm.tsx",
    from: "        {isMissing ? (",
    to: "        {false ? ( // MUTANT",
    expectFail: /空表单点生成：九项全部标记|填全后再生成：标记清零并进入生成中|缺字段时不建任务也不轮询/,
    specs: ["tests/page-flow.spec.tsx"]
  },
  {
    name: "正文: 章节少一章（五章变四章）",
    file: "src/domain/plan.ts",
    from: '  promo_timeline: ["date", "channel", "action", "owner"],',
    to: "  // MUTANT: 该章从列定义里删掉",
    expectFail: /五个章节、顺序与名称逐字对工单|每章都有列名|草稿恰好五个章节/,
    specs: ["tests/domain-plan.spec.ts", "tests/mock-api.spec.ts"]
  },
  {
    name: "正文: 表单字段少一项（九项变八项）",
    file: "src/domain/plan.ts",
    from: '  guests: "嘉宾",',
    to: "  // MUTANT: 字段标签缺失",
    expectFail: /九个字段、标签逐字对工单/,
    specs: ["tests/domain-plan.spec.ts"]
  },
  {
    name: "正文: 章节卡片不再渲染行（空章节）",
    file: "src/mock/eventPlanApi.ts",
    from: "    rows: rowsOf[sectionId],",
    to: "    rows: [], // MUTANT",
    expectFail: /每章都不是空的：正文点名的五章都要有行|每章都不是空的|mock 草稿里每一行的键集合|检查器的每条问题都落在存在的单元格上/,
    specs: ["tests/page-flow.spec.tsx", "tests/domain-plan.spec.ts"]
  },
  {
    name: "正文: 草稿主题不再来自提交表单",
    file: "src/mock/eventPlanApi.ts",
    from: '      topic: rec.form.topic.trim() || "未命名活动方案",',
    to: '      topic: "未命名活动方案", // MUTANT',
    expectFail: /草稿的 topic 来自提交表单——结果页能核对「这份草稿来自这次提交」/,
    specs: ["tests/mock-api.spec.ts"]
  },
  // ---- 失败 / 冲突 / 防重 / 重写 三态与闸 ---------------------------------
  {
    name: "失败态: 页面自造提示顶替接口原文",
    file: "src/pages/ops/eventplan/EventPlanPage.tsx",
    from: '                message={polling.job?.error_message ?? "方案生成失败，请稍后重试"}',
    to: '                message="方案生成失败，请稍后重试" /* MUTANT */',
    expectFail: /失败提示就是接口原文，不是页面自造/,
    specs: ["tests/page-flow.spec.tsx"]
  },
  {
    name: "失败态: 接口不再回中文提示（空 message）",
    file: "src/mock/eventPlanApi.ts",
    from: "      rec.job.error_message = FAILURE_MESSAGE;",
    to: "      rec.job.error_message = \"\"; // MUTANT",
    expectFail: /失败脚本回中文提示，且提示非空可显示|失败提示就是接口原文/,
    specs: ["tests/mock-api.spec.ts", "tests/page-flow.spec.tsx"]
  },
  {
    // 上一轮 MISSED 的原因：只把防重摘掉时，按钮 disabled 那道闸仍在（generating 为真），
    // 跨事件的重复点击被它拦住，测试推不红。真正只有函数内这道闸能防的是「同一拍连点」
    // ——那时 disabled 还没提交。所以既补了连点用例，也把闸做成同步的 ref 重入锁。
    name: "生成中: 不再防重复提交（连点开多个任务）",
    file: "src/pages/ops/eventplan/EventPlanPage.tsx",
    from: "    if (busyRef.current || submitting || generating) return;",
    to: "    // MUTANT: 防重被摘掉",
    expectFail: /生成中再点「生成方案」不会开第二个任务|同一拍里连点两次「生成方案」也只建一个任务（禁用态之外的重入锁）/,
    specs: ["tests/page-flow.spec.tsx"]
  },
  {
    name: "生成中: 按钮不再禁用（div 上的 disabled 语义失效也不管）",
    file: "src/pages/ops/eventplan/EventPlanPage.tsx",
    from: "  const generating = view === \"generating\";",
    to: "  const generating = false; // MUTANT",
    expectFail: /生成中再点「生成方案」不会开第二个任务|生成中表单控件禁用|填全后再生成：标记清零并进入生成中/,
    specs: ["tests/page-flow.spec.tsx"]
  },
  {
    name: "重写: 组件内第二道指令闸被摘（空指令可发）",
    file: "src/pages/ops/eventplan/RewriteModal.tsx",
    from: "    if (!canSubmit || !sectionId) return;",
    to: "    if (!sectionId) return; // MUTANT",
    expectFail: /未填指令时点提交不发请求（按钮 disabled 之外的第二道闸）|换一节重开弹窗，上一节的指令不残留/,
    specs: ["tests/page-flow.spec.tsx"]
  },
  {
    name: "重写: 接口对空指令放行（422 兜底没了）",
    file: "src/mock/eventPlanApi.ts",
    from: '    if (instruction.trim() === "") throw new ApiError(422, REWRITE_NEEDS_INSTRUCTION);',
    to: "    // MUTANT: 422 被摘掉",
    expectFail: /重写要指令：空指令回 422 并带中文提示/,
    specs: ["tests/mock-api.spec.ts"]
  },
  {
    name: "重写: 换一节时上一节指令残留",
    file: "src/pages/ops/eventplan/RewriteModal.tsx",
    from: '    setInstruction("");',
    to: "    // MUTANT: 不再重置",
    expectFail: /换一节重开弹窗，上一节的指令不残留/,
    specs: ["tests/page-flow.spec.tsx"]
  },
  {
    name: "重写: 会连带改写其它章节的问题",
    file: "src/mock/eventPlanApi.ts",
    from: "      lint_issues: draft.lint_issues.filter((i) => i.section_id === sectionId).map((i) => ({ ...i }))",
    to: "      lint_issues: draft.lint_issues.map((i) => ({ ...i })) // MUTANT",
    expectFail: /重写一节不会动到其它章节/,
    specs: ["tests/mock-api.spec.ts"]
  },
  {
    name: "missing_fields: 纯空格不再算缺（空字段被放行）",
    file: "src/mock/eventPlanApi.ts",
    from: '    if (form[key].trim() === "") out.push(key);',
    to: "    if (form[key] === \"\") out.push(key); // MUTANT",
    expectFail: /纯空格算缺，预计人数填 0 不算缺/,
    specs: ["tests/mock-api.spec.ts"]
  },
  {
    name: "missing_fields: 预计人数填 0 被当成缺",
    file: "src/mock/eventPlanApi.ts",
    from: '    if (form[key].trim() === "") out.push(key);',
    to: "    if (form[key].trim() === \"\" || form[key].trim() === \"0\") out.push(key); // MUTANT",
    expectFail: /纯空格算缺，预计人数填 0 不算缺|字段齐全时回空数组并建任务/,
    specs: ["tests/mock-api.spec.ts"]
  },
  {
    name: "missing_fields: 缺字段照样建任务（白烧网关调用）",
    file: "src/mock/eventPlanApi.ts",
    from: "    if (missing.length > 0) return { job_id: null, missing_fields: missing };",
    to: "    // MUTANT: 不再拦",
    expectFail: /缺字段时不建任务：不烧一次网关调用|缺字段时不建任务也不轮询/,
    specs: ["tests/mock-api.spec.ts", "tests/page-flow.spec.tsx"]
  },
  {
    name: "选已有活动: 预填不生效",
    file: "src/pages/ops/eventplan/EventPlanPage.tsx",
    from: "      setForm({ ...found.form });",
    to: "      // MUTANT: 预填被摘掉",
    expectFail: /选中已有活动后九项都预填，且清掉旧的待确认标记/,
    specs: ["tests/page-flow.spec.tsx"]
  },
  {
    name: "选已有活动: 旧的「待确认」标记不清",
    file: "src/pages/ops/eventplan/EventPlanPage.tsx",
    from: "      setMissingFields([]);",
    to: "      // MUTANT: 不清标记",
    expectFail: /选中已有活动后九项都预填，且清掉旧的待确认标记|「手动填写」清空表单，回到逐项填/,
    specs: ["tests/page-flow.spec.tsx"]
  },
  {
    name: "已有活动: 返回内部对象引用（页面改动污染内置数据）",
    file: "src/mock/eventPlanApi.ts",
    from: "    return ACTIVITIES.map((a) => ({ ...a, form: { ...a.form } }));",
    to: "    return ACTIVITIES; // MUTANT",
    expectFail: /返回的是副本：页面改表单不会污染内置数据/,
    specs: ["tests/mock-api.spec.ts"]
  },
  {
    name: "任务不存在: 回空对象而不是 404",
    file: "src/mock/eventPlanApi.ts",
    from: '    if (!rec) throw new ApiError(404, "生成任务不存在或已过期");',
    to: '    if (!rec) return { job_id: jobId, state: "running", progress_percent: 0, error_message: null, draft_id: null, finished_at: null }; // MUTANT',
    expectFail: /未知任务回 404 而不是空对象|两个实例的存储互相隔离/,
    specs: ["tests/mock-api.spec.ts"]
  },
  {
    name: "状态机: timeout 被当成接口状态",
    file: "src/domain/plan.ts",
    from: 'export const SERVER_JOB_STATES = ["queued", "running", "succeeded", "failed"] as const;',
    to: 'export const SERVER_JOB_STATES = ["queued", "running", "succeeded", "failed", "timeout"] as const; // MUTANT',
    expectFail: /timeout 是客户端状态，不属于接口会回的状态/,
    specs: ["tests/domain-plan.spec.ts"]
  },
  {
    name: "数据合规: 虚构数据混入真实企业后缀",
    file: "src/mock/eventPlanApi.ts",
    from: '    summary: "面向会员企业的资源对接与现场洽谈",',
    to: '    summary: "某某集团有限公司主办", // MUTANT',
    expectFail: /活动与草稿文本里没有客户名称痕迹，也不含真实企业后缀/,
    specs: ["tests/mock-api.spec.ts"]
  },
  {
    // 上一轮 MISSED 的原因：fireEvent.change 会直接把 value 写进 DOM，连 readonly 的
    // input 也不例外，所以填表自检（读 DOM 的 value）被骗过去了；真正确认「值进了
    // 组件 state」的证人是「点生成后九项都没有待确认标记」——标记还在就说明值没提交。
    name: "DatePicker: allowInput 关掉（时间项无法手输）",
    file: "src/pages/ops/eventplan/PlanForm.tsx",
    from: "          allowInput",
    to: "          // MUTANT: allowInput 被删",
    expectFail: /时间项能手输：输入框不是只读（allowInput 没开的话用户根本打不进字）/,
    specs: ["tests/page-flow.spec.tsx"]
  },
  {
    name: "提交按钮: tag=\"button\" 被摘（disabled 对 div 无效）",
    file: "src/pages/ops/eventplan/RewriteModal.tsx",
    from: '              tag="button"',
    to: "              /* MUTANT */",
    expectFail: /点「重写本节」出现指令输入框，未填指令不能提交/,
    specs: ["tests/page-flow.spec.tsx"]
  },
  {
    name: "去复核: 出现第二个入口（跳转来源不唯一）",
    file: "src/pages/ops/eventplan/EventPlanPage.tsx",
    from: '                <span className="preview__draft-id" data-testid="draft-id">',
    to: '                <Button tag="button" onClick={goReview} data-testid="go-review-btn">去复核<\/Button>\n                <span className="preview__draft-id" data-testid="draft-id">',
    expectFail: /跳转 URL 就是 \/workbench\/ai-review\/<草稿 id>，且只有一个入口/,
    specs: ["tests/page-flow.spec.tsx"]
  },
  {
    // 只摘重入锁、保留 submitting / generating 那道闸：跨事件的重复点击仍被按钮
    // disabled 拦住，别处不会红。能推红它的只有「同一拍连点」那条用例——
    // 这条变异存在的意义就是证明那条用例真在测 ref，而不是测 disabled。
    name: "生成中: 只摘重入锁（同一拍连点可建多个任务）",
    file: "src/pages/ops/eventplan/EventPlanPage.tsx",
    from: "    if (busyRef.current || submitting || generating) return;",
    to: "    if (submitting || generating) return; // MUTANT",
    expectFail: /同一拍里连点两次「生成方案」也只建一个任务（禁用态之外的重入锁）/,
    specs: ["tests/page-flow.spec.tsx"]
  },
  {
    // 章节入口的计数属性。摘掉后 `[data-rewrite-entry='true']` 数为 0；
    // 而用 testid 前缀计数会「照样通过」——只是把弹窗自己的入口也数了进去。
    name: "章节入口: 专用计数属性被摘（前缀计数会把弹窗入口也算进来）",
    file: "src/pages/ops/eventplan/SectionPreview.tsx",
    from: '          data-rewrite-entry="true"',
    to: "          /* MUTANT: 专用属性被删 */",
    expectFail: /生成成功后出现 5 张章节卡片，标题逐字对工单/,
    specs: ["tests/page-flow.spec.tsx"]
  },
  {
    // 顶部横幅曾借用标记黄，于是每张截图都带六万个「黄底像素」，按像素核对 AC3
    // 就没有唯一证人。把横幅改回黄色，必须被「表单态截图上黄底为 0」抓住。
    name: "证据: 顶部横幅借用标记黄（像素证据不再唯一）",
    file: "src/pages/styles/event-plan.css",
    from: "  background: #eef3fb;",
    to: "  background: #fff3d6; /* MUTANT */",
    expectFail: /未标红黄的截图里不存在成片的红底（标记不是全局底色）|红与黄各自一张卡片截图，且颜色互不串门|截图之后源码没被改过：改了就等于图不反映当前代码/,
    specs: ["tests/evidence.spec.ts"]
  },
];

function runSuite(specs) {
  // --pool=forks: this script starts ~32 vitest processes back to back, and on
  // Windows the default thread pool's shared temp cache hits file-lock EPERM
  // under that churn (seen in practice). Forks cost a little startup but the
  // run never dies on a locked cache file.
  //
  // TEMP/TEMPDIR point inside the repo: vitest's transform cache lives in
  // os.tmpdir(), and %TEMP% writes there intermittently fail with EPERM on
  // Windows — the symptom is a spec file silently not running
  // ("8 passed (8), Errors 1 error"), which would make the baseline check and
  // the post-restore check lie. Same reason as scripts/vitest-run.mjs.
  const tmp = join(ROOT, ".vitest-tmp");
  mkdirSync(tmp, { recursive: true });
  const res = spawnSync(process.execPath, [VITEST, "run", "--pool=forks", "--reporter=basic", ...specs], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    // Colour is off for a pipe anyway; asking for it explicitly keeps the
    // summary regex honest instead of matching through escape sequences.
    env: {
      ...process.env,
      FORCE_COLOR: "0",
      NO_COLOR: "1",
      VITEST_MAX_THREADS: "1",
      TMP: tmp,
      TEMP: tmp,
      TMPDIR: tmp
    }
  });
  return `${res.stdout ?? ""}${res.stderr ?? ""}`.replace(/\u001b\[[0-9;]*m/g, "");
}

const GREEN_SUMMARY = /Test Files\s+\d+ passed \(\d+\)/;

/**
 * 源码文件是 CRLF（Windows 上检出）。锚点一律按 `\n` 书写，匹配与替换前先换成
 * 文件实际用的行尾：否则任何跨行锚点都会「找不到」，而报告长得像测试缺口。
 */
function toFileEol(text, pattern) {
  if (!text.includes("\r\n")) return pattern;
  return pattern.replace(/\r?\n/g, "\r\n");
}

/**
 * `node scripts/mutcheck.mjs --check-anchors` — verify every anchor exists exactly
 * once, without paying a single suite run. Worth having: a stale anchor is
 * reported as MISSED during a real run, i.e. after ~40 minutes of mutating, and
 * it looks like a test gap rather than a bookkeeping error.
 */
function checkAnchors() {
  let bad = 0;
  for (const [i, m] of MUTATIONS.entries()) {
    const path = join(ROOT, m.file);
    let text;
    try {
      text = readFileSync(path, "utf8");
    } catch {
      console.log(`[${i + 1}] NOFILE ${m.file}  ${m.name}`);
      bad += 1;
      continue;
    }
    const from = toFileEol(text, m.from);
    const n = text.split(from).length - 1;
    if (n === 0) {
      console.log(`[${i + 1}] ABSENT  ${m.name}\n         anchor not in ${m.file}`);
      bad += 1;
    } else if (n > 1) {
      console.log(`[${i + 1}] DUP x${n}  ${m.name}\n         ${m.file}`);
      bad += 1;
    }
    for (const spec of m.specs) {
      try {
        readFileSync(join(ROOT, spec), "utf8");
      } catch {
        console.log(`[${i + 1}] NOSPEC ${spec}  ${m.name}`);
        bad += 1;
      }
    }
  }
  console.log(`${MUTATIONS.length - bad}/${MUTATIONS.length} anchors unique and present`);
  process.exit(bad === 0 ? 0 : 1);
}

function main() {
  if (process.argv.includes("--check-anchors")) {
    checkAnchors();
    return;
  }
  // `--only=<子串>` / `--indices=5,35,40`：只跑选中的变异。改一条锚点时不必再等整轮
  // 40 分钟，也避免「改完没验证就重跑全套」的诱惑。它只影响跑哪些条目，判定口径不变。
  // 索引按 1 起（与日志上的 `[ n/55 ]` 一致）——变异名里有中文，走 argv 在 Windows 上
  // 会被代码页折腾，索引没有这个问题。
  const onlyIndex = process.argv.findIndex((a) => a.startsWith("--only="));
  const only = onlyIndex >= 0 ? process.argv[onlyIndex].slice("--only=".length) : null;
  const idxArg = process.argv.find((a) => a.startsWith("--indices="));
  const indices = idxArg
    ? new Set(idxArg.slice("--indices=".length).split(",").map((s) => Number(s.trim())))
    : null;

  console.log("baseline: no mutation…");
  const base = runSuite([]);
  const baseSummary = base.match(/Test Files[^\n]*/)?.[0]?.trim();
  if (!GREEN_SUMMARY.test(base) || /failed/.test(baseSummary ?? "")) {
    console.error("baseline suite is not green — fix that before mutating.\n");
    console.error(base.slice(-4000));
    process.exit(1);
  }
  console.log(`baseline green: ${baseSummary}\n`);

  const caught = [];
  const missed = [];

  for (const [i, m] of MUTATIONS.entries()) {
    if (only && !m.name.includes(only)) continue;
    if (indices && !indices.has(i + 1)) continue;
    const path = join(ROOT, m.file);
    const original = readFileSync(path, "utf8");
    const label = `[${String(i + 1).padStart(2)}/${MUTATIONS.length}]`;
    const from = toFileEol(original, m.from);
    const to = toFileEol(original, m.to);

    if (!original.includes(from)) {
      missed.push({ ...m, reason: "anchor not found — the source moved, the mutation is stale" });
      console.log(`${label} STALE  ${m.name}\n         anchor absent in ${m.file}`);
      continue;
    }
    if (original.split(from).length > 2) {
      missed.push({ ...m, reason: "anchor is not unique — mutation would be ambiguous" });
      console.log(`${label} STALE  ${m.name}\n         anchor appears more than once in ${m.file}`);
      continue;
    }

    writeFileSync(path, original.replace(from, to), "utf8");
    let output = "";
    try {
      output = runSuite(m.specs);
    } finally {
      writeFileSync(path, original, "utf8");
    }

    if (m.expectFail.test(output)) {
      caught.push(m.name);
      console.log(`${label} caught  ${m.name}`);
    } else {
      const summary = output.match(/Test Files[^\n]*/)?.[0]?.trim() ?? "no summary";
      const allGreen = GREEN_SUMMARY.test(output) && !/failed/.test(summary);
      missed.push({ ...m, reason: allGreen ? "the suite stayed green" : "something failed, but not the named test" });
      console.log(`${label} MISSED  ${m.name}\n         wanted ${m.expectFail}\n         got: ${summary}`);
    }
  }

  console.log("\npost-restore check (tree must be clean again)…");
  const after = runSuite([]);
  const afterSummary = after.match(/Test Files[^\n]*/)?.[0]?.trim() ?? "no summary";
  console.log(`after restore: ${afterSummary}`);
  if (!GREEN_SUMMARY.test(after) || /failed/.test(afterSummary)) {
    // Keep the vitest output, not just the summary line: a red post-restore run
    // is either leftover mutation damage or an unstable test, and both need the
    // failing test's name to tell apart. (A previous run failed here with only
    // the summary captured, which made the incident impossible to diagnose.)
    console.error("\n--- post-restore output (tail) ---\n" + after.slice(-6000));
    // One retry: 33 back-to-back vitest starts under a single-thread fork pool
    // can push one async assertion past its wait window. A retry distinguishes
    // that from real damage; if the retry is green, the log still says so out
    // loud and the flaky test gets investigated separately.
    console.error("retrying once…");
    const retry = runSuite([]);
    const retrySummary = retry.match(/Test Files[^\n]*/)?.[0]?.trim() ?? "no summary";
    if (!GREEN_SUMMARY.test(retry) || /failed/.test(retrySummary)) {
      console.error(`after retry: ${retrySummary}`);
      console.error("\n--- retry output (tail) ---\n" + retry.slice(-6000));
      console.error("restore check failed twice — the tree is red with no mutation applied.");
      process.exit(1);
    }
    console.error(`retry green: ${retrySummary}`);
    console.error("but the first post-restore run was red — treat that test as flaky and investigate.\n");
  }

  // `--only` 下分母是本轮实际跑的条数，不是清单总数——否则日志上的数字会骗人。
  const ran = caught.length + missed.length;
  console.log(`\n${caught.length}/${ran} mutations caught${only ? ` (filtered by --only=${only})` : ""}`);
  if (missed.length > 0) {
    console.error(`uncaught (${missed.length}):`);
    for (const m of missed) console.error(`  - ${m.name}: ${m.reason}`);
    process.exit(1);
  }
  console.log("every mutation was caught by the named test — the assertions bite.");
}

main();