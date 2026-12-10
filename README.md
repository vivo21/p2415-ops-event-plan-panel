# S5-OPS-012 · 会员空间平台 工作台活动方案面板

工作台页面 `/workbench/ops/event-plan`：左侧需求表单（选择已有活动 / 手动填写九项）、
生成任务轮询（每 2 秒一次，最多 45 次）、右侧按章节分卡片的只读草稿预览（检查器问题
以红 / 黄标在对应字段上）、每章分节重写、底部「去复核」跳转复核队列。

对应工单【本单范围】与四条验收标准（AC），文末有逐条对照表。

## 技术栈

- React 18 + TypeScript 5.6 + Vite 5
- UI：TDesign React 1.19（工单的统一约定）
- 测试：Vitest 2.1 + @testing-library/react 16 + jsdom 25；截图脚本用 playwright-core 驱动本机 Edge
- 数据：mock 接口层（`src/mock/eventPlanApi.ts`），按 HTTP 语义建模；真接口就绪后只换实现（见「对接点」）

## 运行

```bash
npm install
npm run dev          # 开发服务器，http://127.0.0.1:2415
npm run build        # tsc -b && vite build
npm run preview      # 预览构建产物，端口 2415（截图脚本用的就是这个端口）
```

本仓库是单页交付：根路径渲染的就是 `/workbench/ops/event-plan` 这个页面组件，
工单里的路径由客户侧路由表挂载它时决定（本项目不带路由库，见「对接点」）。

## 测试

```bash
npm test             # 全部组件测试（Vitest，--pool=forks）
npm run typecheck    # tsc -b
```

`scripts/vitest-run.mjs` 是 Vitest 的包装：把 `TEMP` / `TEMP` / `TMPDIR` 指到仓库内的
`.vitest-tmp`。Windows 上 Vitest 的转写缓存默认落在 `%TEMP%`，那里的写入偶发 EPERM，
症状是某个 spec 文件静默不跑（汇总写成「8 passed, Errors 1 error」）——那会让「全绿」
这个数字说谎，所以宁可把缓存放进仓库。

## 证据（截图与反向验证）

```bash
npm run build
npm run evidence:screenshots   # 13 张截图 + evidence/screenshots/manifest.json
npm test                       # 含 tests/evidence.spec.ts：核对每张图与它声称证明的东西
npm run mutcheck               # 55 条变异反向验证（约 45 分钟）
npm run evidence:log           # 生成 evidence/test-raw.log（原始输出 + 证据文件 sha 清单）
```

截图不是装饰，四点保证它是证据：

1. **从构建产物上拍**：`vite preview` 起 `dist/`——买家跑的就是这个产物，不是带 HMR 的 dev server。
2. **状态靠真实操作抵达**：真实鼠标点开活动下拉、选中选项、点「生成方案」。超时那张真的等满
   45 次 × 2 秒（`TIMEOUT_WAIT_MS = 45 * 2000 + 15_000`），不是脚本自己塞进去的提示。
3. **每张图带结构化读数**：待确认条数、轮询计数、染色格子集合（`section:row:field=level`）、
   按钮 `data-href`、draft_id、画面上那句提示的原文等；`tests/evidence.spec.ts` 按 AC 反向核对。
4. **按像素核对颜色**：`scripts/png-pixels.ts` 手写 PNG 解码（不引入第三方依赖），按
   `src/pages/ops/eventplan/theme.ts` 声明的十六进制数具体像素个数。表单态截图上红黄像素必须为
   0；AC3 的两张卡片截图上，红底只出现在含 error 的那张、黄底只出现在含 warning 的那张，
   另一个色通道为 0。

`manifest.json` 还带**源码与构建产物指纹**：`evidence.spec` 会重算 12 个页面源文件与 `dist`
产物的 sha256。改了代码却没重拍截图 → 测试红。少了这一环，「图与账分开写」只能证明拍照那一刻
图文一致，证不了拍照之后没人改过代码（这个洞是在反向验证里跑出来的：改 CSS 而全套仍绿）。

指纹对文本算的是**换行归一化后**的 sha256（`sha256Text`，PNG 仍用原始字节）：交付仓库检出时
git 会把 CRLF 归一成 LF，按原始字节比对，客户在本机 clone 下来会看到两个假红——「有人改过源码」
和「换行风格不同」是两件事，不该由同一个断言报。`dist` 不入库，所以那条构建产物比对在没有
`dist/index.html` 时跳过（比对的意义是「你重新 build 过就要重拍」，没有产物时无从比对）。

### 反向验证（mutcheck）

`scripts/mutcheck.mjs` 逐条把实现改坏——改一个决策，不是删一整个文件——只有**指名的那个用例**
失败才算 caught，别的东西偶然红了也不算。55 条覆盖：轮询节奏与 45 次上限、卸载与重新生成时的
令牌作废、字段级落点判定（不看 `field` 会整行连带、不看 `row_id` 会整柱染色）、红黄两组颜色、
章节与表单字段的逐字清单、missing_fields 三态、重写的三道闸、防重入锁、去复核 URL 与入口唯一性、
数据合规、截图证据链本身。

两条经验值得写下来：

- **等价变异要认出来。** 把卸载清理里的 `mountedRef.current = false` 单独改成 `true` 推不红任何
  测试——同一段 cleanup 还有 `generationRef += 1` 与 `clearTimeout` 兜底，行为一点没变。这不是
  测试漏了，是变异无效；要拆就得把三件套一起摘。
- **`--check-anchors` 先跑。** 锚点失效在正式跑里表现为 MISSED，那已是 40 分钟之后，而且长得
  像测试缺口。`node scripts/mutcheck.mjs --check-anchors` 秒级发现。`--indices=5,35` 可只跑选中
  的条目（变异名含中文，走 argv 在 Windows 上会被代码页折腾，索引没有这个问题）。

## 目录

```
src/
  domain/plan.ts             领域单源：章节 / 列名 / 中文表头 / 九项字段 / job 状态 / 落点判定 / 复核路径
  mock/eventPlanApi.ts       mock 接口：三个场景脚本、missing_fields、轮询状态机、重写与 422
  pages/ops/eventplan/
    EventPlanPage.tsx        页面与状态机（表单 / 生成中 / 超时 / 失败 / 结果）
    PlanForm.tsx             九项控件 + 「待确认」标记放在各自字段容器里
    SectionPreview.tsx       章节卡片、字段级红黄标记、整节级问题
    RewriteModal.tsx         重写指令弹窗（提交入口只有一个）
    usePolling.ts            轮询：链式 setTimeout、generation 令牌、次数渲染出去
    copy.ts                  工单点名的中文文案（唯一来源）
    theme.ts                 标记颜色（唯一来源，CSS 与截图脚本共用）
  pages/styles/event-plan.css
tests/
  domain-plan.spec.ts        领域单源与逐字清单
  mock-api.spec.ts           mock 的 HTTP 语义与数据合规
  ac2-polling.spec.tsx       AC2：假定时器下的 45 次上限与停止
  page-flow.spec.tsx         页面接线：文案、待确认、防重、重写、AC4
  ac3-marking.spec.tsx       AC3：染色格子集合恰好等于检查器的字段级问题
  theme-parity.spec.ts       CSS 与 theme.ts 的颜色一致
  copy-ticket.spec.ts        文案对工单原文（把工单原句按字面写死，与 copy.ts 对撞）
  evidence.spec.ts           截图与读数 / 像素 / 指纹一致
scripts/
  shoot.mjs  png-pixels.ts  mutcheck.mjs  vitest-run.mjs  evidence-log.mjs
evidence/
  screenshots/*.png + manifest.json
  mutcheck-raw.log           55 条变异的完整运行日志
  test-raw.log               测试原始输出 + 证据文件 sha 清单
```

## 对接点（工单：依赖其他工单的接口用 mock 先行，并在 README 写明）

本单依赖 **S5-GW（模型网关与 AI 复核队列）**。页面只依赖一个窄接口
`EventPlanPage.EventPlanApiLike`（五个方法），换真接口不用改页面：

| 页面上的调用 | 真实接口 |
| --- | --- |
| `listActivities()` | `GET /api/ops/activities` |
| `createGenerateJob(form, scenario)` | `POST /api/ops/plan-jobs` |
| `getJob(jobId)` | `GET /api/ops/jobs/{job_id}`（正文点名的那个） |
| `getDraft(draftId)` | `GET /api/ops/drafts/{draft_id}` |
| `rewriteSection(draftId, sectionId, instruction)` | `POST /api/ops/drafts/{draft_id}/sections/{section_id}/rewrite` |

替换位置只有 `src/App.tsx` 里那一行 `new EventPlanApi(40)`（参数是每次调用的模拟延迟 ms）。
组件测试直接实现这个窄接口，不经过 mock。

其它约定：

- **本项目不带路由库。**「去复核」的路径由 `reviewPathFor(draftId)` 给出
  （`/workbench/ai-review/<draft_id>`，draft_id 经 `encodeURIComponent`），页面通过 `onNavigate`
  或 `window.location.assign` 跳转。集成到工作台路由表时把 `onNavigate` 注入为真实导航即可，
  拼路径的逻辑不用改。
- **`?scenario=success|failed|never_finishes` 只用于取证**：让截图脚本能直接进入失败 / 超时态，
  不必真等 90 秒或手工干预网络。它只选 mock 脚本，不参与任何业务判定；接真接口后这个参数应删掉。
  **页面上没有场景开关**：三态只从 URL 参数或组件 prop（`initialScenario`）注入，交付页面里
  客户看不到、也切不了。组件测试需要「先点开关再点生成」时，用 `devScenarioPicker` 打开
  一个只存在于测试里的单选组（默认关闭，`page-flow.spec` 有用例锁住这一点）。
- **job_id / draft_id 当 opaque 字符串传**：mock 生成的是 `job-1002` / `draft-502` 这种形状，
  真接口下换成 UUID；页面不解析其结构，所以换 id 方案不影响前端。
- 本单不涉及金额，没有「分」的存储。

## 数据与保密

只用虚构数据：活动、草稿、章节内容、检查问题、人名全部手写内置在
`src/mock/eventPlanApi.ts`（`ACTIVITIES` / `buildSections` / `buildIssues`），不含任何真实个人
或企业信息，交付物里不出现客户名称。`tests/mock-api.spec.ts` 有一条用例断言内置数据里不出现
「有限公司」「股份有限公司」「集团」这类真实企业后缀——新增数据时被它拦住。

## AC 对照

| # | 验收标准（工单原文） | 实现 | 证据 |
| --- | --- | --- | --- |
| 1 | Each of the 4 states has a screenshot; the result screenshot shows 5 section cards and a top notification. | `EventPlanPage` 的 `view` 派生自表单阶段 + 轮询阶段，不自己维护计数；顶部横幅不受状态影响 | `evidence/screenshots/01-form-empty` / `03-generating` / `05-failed` / `06-result-5-sections`；`tests/evidence.spec.ts`「AC1」段（`section_cards === 5`、横幅逐字）；`tests/page-flow.spec.tsx`「结果态」「顶部固定提示」段 |
| 2 | Polling stops after 45 attempts and displays a timeout message (component test, using fake timers). | `usePolling`：链式 `setTimeout(tick, 2000)`；`attempts >= maxAttempts` 判超时后 return，不再排下一次 | `tests/ac2-polling.spec.tsx`（假定时器；断言第 45 次后**没有第 46 次请求**、上限是 45 而不是 44、间隔恰好 2000ms、慢响应不叠加请求）；`evidence/screenshots/03-generating` + `04-timeout` |
| 3 | Error-level check issues are highlighted in red on the corresponding fields in the preview (screenshot). | `plan.ts` 的 `issuesOf(sectionId, rowId, field)` + `dominantLevel`；`SectionPreview` 只按 class 染色，不写 inline style | `tests/ac3-marking.spec.tsx`（染色格子集合恰好等于字段级问题，同行其它列 / 同列其它行 / 全表都不被连带）；`evidence/screenshots/06,07,08` + `evidence.spec` 的像素核对；`tests/theme-parity.spec.ts` |
| 4 | The "Go to Review" button's redirect URL contains draft_id (component test). | `reviewPathFor(draft.draft_id)` → `onNavigate` | `tests/page-flow.spec.tsx`「AC4」段（URL 等于 `/workbench/ai-review/<草稿 id>` 且入口只有一个；没生成出草稿时不给入口）；`evidence/screenshots/12-go-review-draft-id` |

【本单范围】点名的中文要求，逐条落在这些位置。`tests/copy-ticket.spec.ts` 把工单原句**按字面写死**
再与 `copy.ts` 对撞——只引常量的测试只能证明「界面 == copy.ts」，证不了「copy.ts == 工单原文」：

| 要求（原文片段） | 落点 |
| --- | --- |
| 选择已有活动或手动填写（主题、类型、目标、目标人群、预计人数、时间、场地、嘉宾、约束） | `plan.ts` `FORM_FIELD_IDS` / `FORM_FIELD_LABELS`（九项，逐字）；`PlanForm` |
| missing_fields 返回后在**对应控件旁**显示「待确认」 | `PlanForm.field()` 把标记放进该项自己的容器；`page-flow.spec` 断言九项标记都在各自 `field-<id>` 内且计数为 9 |
| 每 2 秒一次，最多 45 次，超时显示「生成较慢，可稍后在生成历史中查看」并停止轮询 | `copy.ts` `TIMEOUT_MESSAGE` + `usePolling`；`ac2-polling.spec`；`04-timeout.png` |
| 失败时显示接口返回的中文提示 | `EventPlanPage` 用 `polling.job.error_message`；截图读数 `failure_text` 逐字等于 mock 的 `FAILURE_MESSAGE`，`data-from-api=true` |
| 按章节分卡片只读展示（议程表格、分工列表、物料清单、宣传节奏时间轴、风险预案） | `plan.ts` `SECTION_IDS` / `SECTION_TITLES` / `SECTION_COLUMNS`；`domain-plan.spec` 逐字对工单并检查每章都有行 |
| 检查器问题以红 / 黄标记显示在对应字段 | 见 AC3 |
| 每个章节有「重写本节」按钮，打开指令输入框调用分节重写接口 | `SectionPreview` + `RewriteModal`；`page-flow.spec`（指令必填的三道闸、请求带该节 id 与指令原文、422 显示接口原文且不关弹窗、换节不残留）；`09,10,11.png` |
| 底部按钮「去复核」跳转 `/workbench/ai-review/:draft_id` | 见 AC4 |
| 页面顶部固定提示「AI 草稿，需复核确认后才能使用，系统不会自动对外发送」 | `copy.ts` `AI_DRAFT_BANNER`；`evidence.spec` 核对六种状态的截图上都在场且逐字一致 |

【交付物】对照：页面代码（`src/pages/ops/eventplan/`）、mock 数据（`src/mock/eventPlanApi.ts`）、
表单 / 生成中 / 结果 / 失败 四种状态截图（`evidence/screenshots/01,03,06,05`，另附超时与 AC3/AC4 特写）、
组件测试（`tests/*.spec.tsx`）、README（本文件）。

## 实现要点（为什么这样写）

- **链式 `setTimeout` 而不是 `setInterval`**：`setInterval` 不管上一次请求回没回，网关慢时查询会
  叠成并发，「最多 45 次」就不再是真的上限。链式做法同一时刻最多一个在途请求，代价是墙上时间略
  多于 90 秒（含每次往返）——正文的「约 90 秒」是量级描述，硬指标是次数。
- **generation 令牌**：轮询途中改表单重新生成、或组件被卸载，响应回来时令牌不是当前值就丢弃，
  既不覆盖新任务的状态，也不给已卸载组件 setState。
- **轮询次数渲染到界面上**（「已查询 N/45 次」）：测试与截图读的是页面自己渲染的数，不是内部状态
  的自说自话。
- **防重三重，缺一不可**：`busyRef`（同一 tick 内连点——此时 `disabled` 还没提交，闭包里的
  `submitting` / `generating` 也还是旧值）、`submitting || generating`（跨事件循环）、按钮
  `disabled`。摘掉任一层都有对应变变异被抓住。
- **TDesign `Button` 默认渲染成 `div`**（`tag?: 'button' | 'a' | 'div'`），`disabled` 对 div 完全
  无效——这是真实可访问性缺陷，不只是测试问题，所以每个交互按钮都显式 `tag="button"`。
- **`DatePicker` 要 `allowInput`**：默认 `allowInput: false`，渲染出的 input 是 readonly，用户根本
  打不进日期时间。而 jsdom 里 `fireEvent.change` 连 readonly 的 input 都能写进值，「填进去」类用例
  看不出这个缺陷，所以另有一条用例直接断言 `input.readOnly === false`。
- **testid 前缀不能重叠**：本单三次栽在同一件事上——`[data-testid^='missing-']` 会把汇总提示数进去
  （9 变 10）、`section-` 会把整节级问题数进去（5 变 6）、`rewrite-` 会把弹窗自己的入口数进去
  （5 变 11）。计数一律改用专用属性（`data-missing-mark` / `data-rewrite-entry`），而不是让计数去
  容忍撞名。
- **标记颜色只有一个来源**：`theme.ts` 声明十六进制，CSS 用同样的字面量，`theme-parity.spec` 核对
  两边；组件不写 inline style。顶部横幅曾借用标记黄，结果每张截图都带六万个「黄底像素」，按像素
  核对 AC3 就失去唯一证人——横幅已换成自己的蓝色配色，`ISSUE_COLORS` 的四个十六进制只出现在检查器
  标记上。
- **`testTimeout: 20_000`**：「每 2 秒一次」是工单给定的硬节奏，页面没有缩短它的开关，走完整生成
  流程的用例天然要等 4–6 秒（3 次查询 + 往返）。默认 5 秒会把这些没挂的用例判成超时。
