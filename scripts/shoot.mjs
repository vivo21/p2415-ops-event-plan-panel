/**
 * 从**构建产物**上拍四条 AC 与正文要求的状态截图。
 *
 * 让截图成为证据而不是装饰的几点：
 *  - 用 `vite preview` 起 `dist/`——买家跑的就是这个产物，不是带 HMR 覆盖层的 dev server；
 *  - 状态靠**真实鼠标与键盘操作**抵达（Playwright 驱动本机 Edge）：点活动下拉、选选项、
 *    点「生成方案」。截的是用户真实操作产生的画面，不是为拍照搭的专用 rig；
 *  - 等的是 AC 与正文点名的结构（九条「待确认」、进度条与轮询计数、超时原句、接口中文
 *    提示、五张章节卡片、字段级红黄标记），并且**等入场动画结束**再拍。TDesign 的
 *    dialog/message 动画约 200ms，卡在中间帧会拍到半透明弹窗——那是没人见过的状态；
 *  - 每张图落盘后回读 PNG，按 theme.ts 声明的十六进制数**具体像素个数**。AC3 的
 *    「对应字段被染成红/黄」于是有字节级证据，而不是「看着像」。十六进制直接从
 *    src/pages/ops/eventplan/theme.ts 解析，审核与组件读同一份；
 *  - 每张记录都带 caption 与被断言的结构化读数（evidence.spec.ts 会逐条核对），
 *    图与账对不上就是红。
 *
 * 运行：`npm run build && npm run evidence:screenshots`
 */

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { preview } from "vite";
import { chromium } from "playwright-core";
import { countExactPixels, readPng, sha256, sha256Text } from "./png-pixels.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const OUT_DIR = join(ROOT, "evidence", "screenshots");
const VIEWPORT = { width: 1600, height: 1000 };
const PORT = 2415;

/**
 * 弹窗 / 提示条入场的等待时间。TDesign Dialog 的 zoom+fade 约 0.2s；留 320ms 余量。
 * 少于这个值会拍到动画中间帧：弹窗半透明、底下的表单文字透穿、指令输入框糊成一团。
 */
const ANIMATION_SETTLE_MS = 320;

/**
 * 超时截图要等满 45 次 × 2 秒。这是正文给的硬预算，页面没有缩短它的开关，
 * 所以这里就等满——截图上那句提示必须真是第 45 次查询之后出现的，
 * 而不是脚本自己塞进去的。
 */
const TIMEOUT_WAIT_MS = 45 * 2000 + 15_000;

// Windows 上 Edge 的两个标准安装位置。
const EDGE_PATHS = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe"
];

function findEdge() {
  for (const p of EDGE_PATHS) if (existsSync(p)) return p;
  throw new Error(`找不到 Edge：${EDGE_PATHS.join(" 或 ")}`);
}

/**
 * 直接从源码解析 theme.ts 声明的十六进制，而不是 import 它：
 * theme.ts 在 src/ 下用无扩展名 import，`node scripts/shoot.mjs` 解析不了。
 * 读组件编译时用的同一段文本，像素审核才诚实。
 */
function issueHexes() {
  const src = readFileSync(join(ROOT, "src", "pages", "ops", "eventplan", "theme.ts"), "utf8");
  const errorBlock = /error:\s*\{([^}]*)\}/.exec(src)?.[1] ?? "";
  const warningBlock = /warning:\s*\{([^}]*)\}/.exec(src)?.[1] ?? "";
  const pick = (block) => ({
    bg: /bg:\s*"(#[0-9a-fA-F]{6})"/.exec(block)?.[1],
    border: /border:\s*"(#[0-9a-fA-F]{6})"/.exec(block)?.[1]
  });
  const error = pick(errorBlock);
  const warning = pick(warningBlock);
  if (!error.bg || !error.border || !warning.bg || !warning.border) {
    throw new Error("theme.ts 不再声明 error/warning 的 bg 与 border 十六进制");
  }
  return { error, warning };
}

/** 工单点名的文案也从 copy.ts 解析，截图脚本不另写一份中文。 */
function ticketCopy() {
  const src = readFileSync(join(ROOT, "src", "pages", "ops", "eventplan", "copy.ts"), "utf8");
  const grab = (name) => new RegExp(`export const ${name} = "([^"]+)"`).exec(src)?.[1];
  const out = {
    missing: grab("MISSING_HINT"),
    timeout: grab("TIMEOUT_MESSAGE"),
    rewrite: grab("REWRITE_BUTTON"),
    review: grab("GO_REVIEW_BUTTON"),
    banner: grab("AI_DRAFT_BANNER"),
    generate: grab("GENERATE_BUTTON")
  };
  for (const [k, v] of Object.entries(out)) {
    if (!v) throw new Error(`copy.ts 里读不到 ${k}`);
  }
  return out;
}

/**
 * 截图所依据的源码与构建产物指纹。
 *
 * 为什么必须有：`tests/evidence.spec.ts` 核对的是 manifest 里记下的读数和 PNG 字节，
 * 所以**改了源码却不重拍截图，它不会红**——图就不反映当前交付的代码了，而这正是
 * 「证据」最怕的事（一次 mutcheck 里改 CSS 却全绿，暴露的就是这个洞）。
 * 指纹把两边钉在一起：任何一个页面源文件、样式、或 dist 产物与截图时刻不一致，
 * evidence.spec 就要求重拍。
 */
function fingerprint() {
  const files = [
    "index.html",
    "vite.config.ts",
    "src/pages/ops/eventplan/EventPlanPage.tsx",
    "src/pages/ops/eventplan/PlanForm.tsx",
    "src/pages/ops/eventplan/SectionPreview.tsx",
    "src/pages/ops/eventplan/RewriteModal.tsx",
    "src/pages/ops/eventplan/usePolling.ts",
    "src/pages/ops/eventplan/theme.ts",
    "src/pages/ops/eventplan/copy.ts",
    "src/pages/styles/event-plan.css",
    "src/domain/plan.ts",
    "src/mock/eventPlanApi.ts"
  ];
  const sources = {};
  // 归一化换行后再哈希：客户 clone 下来的换行与本机不同，原始字节会假红。
  for (const f of files) sources[f] = sha256Text(join(ROOT, f));

  // dist 里的入口 JS / CSS：文件名带内容 hash，构建一变名字就变。记录名字与 sha，
  // 让「重新 build 但没重拍截图」同样成为测试失败。
  const html = readFileSync(join(ROOT, "dist", "index.html"), "utf8");
  const assets = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g)].map((m) => m[1]);
  if (assets.length === 0) throw new Error("dist/index.html 里没有引用任何 asset——先 npm run build");
  const dist = {};
  for (const a of assets) dist[a] = sha256Text(join(ROOT, "dist", a));

  return { sources, dist };
}

const manifest = [];

function record(file, extra) {
  const path = join(OUT_DIR, file);
  const img = readPng(path);
  manifest.push({
    file: `evidence/screenshots/${file}`,
    width: img.width,
    height: img.height,
    bytes: statSync(path).size,
    sha256: sha256(path),
    ...extra
  });
  console.log(`  ${file}  ${img.width}x${img.height}  ${manifest.at(-1).bytes} B`);
}

/** 数每个声明色在图上占了多少像素（AC3 的字节级证据）。 */
function markPixelCounts(file) {
  const img = readPng(join(OUT_DIR, file));
  const hexes = issueHexes();
  return {
    error_bg: countExactPixels(img, hexes.error.bg),
    error_border: countExactPixels(img, hexes.error.border),
    warning_bg: countExactPixels(img, hexes.warning.bg),
    warning_border: countExactPixels(img, hexes.warning.border)
  };
}

/** 页面上当前的结构化读数（截图与账目对得上的凭据）。 */
async function readings(page) {
  return await page.evaluate(() => {
    const q = (sel) => document.querySelector(sel);
    const n = (sel) => document.querySelectorAll(sel).length;
    const marked = [...document.querySelectorAll("[data-cell]")]
      .filter((td) => td.dataset.issueLevel && td.dataset.issueLevel !== "none")
      .map((td) => `${td.dataset.cell}=${td.dataset.issueLevel}`);
    return {
      banner_present: !!q("[data-testid='ai-banner']"),
      banner_text: q("[data-testid='ai-banner']")?.textContent ?? null,
      // 顶部提示的**几何位置**。只断言 present + text 抓不到「提示被画在页面中部」：
      // 上一版 12 号图先滚到底部再拍整页，提示就落在 y≈198，文字全对、位置全错。
      // 视口 / 整页截图里它必须贴顶（<= 8px），这是 AC「fixed banner at the top」的
      // 唯一可断言形态。
      banner_top: (() => {
        const b = q("[data-testid='ai-banner']");
        return b ? Math.round(b.getBoundingClientRect().top) : null;
      })(),
      /** 展开态下拉里的选项文案（13 号图用；中文闸门要在这条路径上也留证）。 */
      select_options: Array.from(document.querySelectorAll(".t-select-option")).map(
        (node) => node.textContent?.trim() ?? ""
      ),
      /**
       * 可见文本里 4 个以上连续拉丁字母的片段。
       *
       * 上一版的中文闸门是「扫源码里的中文串字面量」，于是漏掉了两种真事：
       * `Alert close="dismiss"` 把属性值印成文字，以及「接口行为（mock）」这个
       * 硬编码在 JSX 里的标签——它们在源码里都不算「中文串里混英文」。
       * 现在改成读渲染后的 innerText，并且在**每张截图**上都留一份读数。
       * `job-1001` / `draft-502` 这类不透明 id 先剥掉：它们是字段值，不是文案。
       */
      latin_runs: (() => {
        const text = (document.body.innerText || "")
          .replace(/job-\d+/g, " ")
          .replace(/draft-\d+/g, " ");
        return Array.from(new Set(text.match(/[A-Za-z]{4,}/g) ?? []));
      })(),
      missing_marks: n("[data-missing-mark='true']"),
      job_progress_present: !!q("[data-testid='job-progress']"),
      poll_attempts: q("[data-testid='poll-attempts']")?.textContent ?? null,
      poll_interval: q("[data-testid='poll-interval']")?.textContent ?? null,
      timeout_alert_present: !!q("[data-testid='timeout-alert']"),
      timeout_text:
        q("[data-testid='timeout-alert'] .t-alert__message")?.textContent ??
        q("[data-testid='timeout-alert']")?.textContent ??
        null,
      timeout_job_ref: q("[data-testid='timeout-job-ref']")?.textContent ?? null,
      failure_alert_present: !!q("[data-testid='failure-alert']"),
      failure_from_api: q("[data-testid='failure-alert']")?.getAttribute("data-from-api") ?? null,
      // 直接把画面上那句提示抓下来：证明「显示的是接口给的那句话」，
      // 而不是靠 caption 转述一句「画面显示的是接口原文」。
      failure_text:
        q("[data-testid='failure-alert'] .t-alert__message")?.textContent ??
        q("[data-testid='failure-alert']")?.textContent ??
        null,
      section_cards: n("[data-testid^='section-']"),
      marked_cells: marked,
      marked_total: marked.length,
      marked_error: marked.filter((m) => m.endsWith("=error")).length,
      marked_warning: marked.filter((m) => m.endsWith("=warning")).length,
      // 章节入口计数用专用属性：`[data-testid^='rewrite-']` 会把弹窗自己的
      // rewrite-modal / rewrite-submit / rewrite-instruction 等一并数进去。
      rewrite_buttons: n("[data-rewrite-entry='true']"),
      rewrite_modal_present: !!q("[data-testid='rewrite-modal']"),
      rewrite_can_submit: q("[data-testid='rewrite-submit']")?.getAttribute("data-can-submit") ?? null,
      whole_section_issues: n("[data-testid^='whole-issue-']"),
      go_review_entries: n("[data-testid='go-review-btn']"),
      go_review_href: q("[data-testid='go-review-btn']")?.getAttribute("data-href") ?? null,
      draft_id: q("[data-testid='draft-id']")?.textContent ?? null,
      draft_topic: q("[data-testid='draft-topic']")?.textContent ?? null
    };
  });
}

async function shot(page, file, caption, beforeCapture, mode = "full", elementSelector = null) {
  if (beforeCapture) await beforeCapture();
  // 整页 / 视口截图前必须把滚动归零。
  // `position: fixed` 的元素（顶部提示、弹窗遮罩）在整页截图里画在**当前滚动位置**上：
  // 先 scrollIntoView 到底部按钮再拍整页，那条「页面顶部固定提示」就会被画到页面中部，
  // 图反而成了 AC 的反证。元素截图由 Playwright 自己滚到目标，不受这条影响。
  if (mode !== "element") await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(ANIMATION_SETTLE_MS);
  const r = await readings(page);
  // 三种取法：
  // - full：整页（看整体布局与状态）；
  // - viewport：当前视口（内容随滚动变化）；
  // - element：只截某个元素——上一版用 viewport 拍 AC3 特写，两张只差几十字节
  //   （fullPage/viewport 对被标记的表格几乎没差别），等于交近似重复的图当两份证据。
  //   元素级截图装的就是含标记的那张卡片，红与黄各自一张，看得清也数得出。
  if (mode === "element" && elementSelector) {
    await page.locator(elementSelector).screenshot({ path: join(OUT_DIR, file) });
  } else {
    await page.screenshot({ path: join(OUT_DIR, file), fullPage: mode === "full" });
  }
  record(file, { caption, mode, element: elementSelector, pixels: markPixelCounts(file), readings: r });
  return r;
}

/** 点开「选择已有活动」并选中第一项：真实点击路径。 */
async function pickActivity(page, label) {
  await page.locator("[data-testid='activity-select'] .t-select__wrap").click();
  await page.locator(".t-select-option", { hasText: label }).first().click();
  await page.waitForTimeout(ANIMATION_SETTLE_MS);
}

/** 点「生成方案」。 */
async function clickGenerate(page) {
  await page.locator("[data-testid='generate-btn']").click();
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const copy = ticketCopy();
  // 先取指纹：截图反映的是这一刻的源码与产物，之后若有改动，evidence.spec 会要求重拍。
  const print = fingerprint();

  const server = await preview({
    root: ROOT,
    logLevel: "warn",
    preview: { port: PORT, strictPort: true, host: "127.0.0.1" }
  });
  const base = `http://127.0.0.1:${PORT}/`;

  const browser = await chromium.launch({
    executablePath: findEdge(),
    args: ["--no-first-run", "--no-default-browser-check"]
  });
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  const page = await context.newPage();

  try {
    // ---- 01 表单态：空表单 + 活动选择器 + 顶部固定提示 ------------------
    await page.goto(base, { waitUntil: "networkidle" });
    await page.locator("[data-testid='plan-form']").waitFor();
    await shot(page, "01-form-empty.png", "表单态（AC1 四态之一）：九项手动填写 + 「选择已有活动」+ 顶部固定提示「AI 草稿，需复核确认后才能使用，系统不会自动对外发送」");

    // ---- 02 待确认：点生成后九项「待确认」在对应控件旁 ------------------
    await clickGenerate(page);
    await page.locator("[data-testid='missing-topic']").waitFor();
    await shot(
      page,
      "02-form-missing-hint.png",
      `正文要求：missing_fields 返回后在对应控件旁显示「${copy.missing}」。空表单点「${copy.generate}」后九项全部标记，任务未创建（无「生成中」画面）`
    );

    // ---- 03 生成中：进度 + 已查询 N/45 次 + 每 2 秒一次 -----------------
    await page.goto(`${base}?scenario=never_finishes`, { waitUntil: "networkidle" });
    await pickActivity(page, "产业资源对接会");
    await clickGenerate(page);
    await page.locator("[data-testid='job-progress']").waitFor();
    // 多等一拍让轮询计数至少走到 2，截图上的「已查询 N 次」才是真的在轮询。
    await page.waitForTimeout(2600);
    await shot(
      page,
      "03-generating.png",
      "生成中（AC1 四态之一；AC2 的节奏证据）：进度条 + 界面自己数出「已查询 N/45 次」+「每 2 秒查询一次」"
    );

    // ---- 04 超时：等满 45 次 × 2 秒，显示正文原句 ----------------------
    await page.locator("[data-testid='timeout-alert']").waitFor({ timeout: TIMEOUT_WAIT_MS });
    await shot(
      page,
      "04-timeout.png",
      `超时态（AC2）：第 45 次查询后停止轮询，显示正文原句「${copy.timeout}」，并给出任务号供生成历史查询`
    );

    // ---- 05 失败：显示接口回传的中文提示 ------------------------------
    await page.goto(`${base}?scenario=failed`, { waitUntil: "networkidle" });
    await pickActivity(page, "产业资源对接会");
    await clickGenerate(page);
    await page.locator("[data-testid='failure-alert']").waitFor();
    await shot(page, "05-failed.png", "失败态（AC1 四态之一）：画面显示的是接口回传的中文提示原文（data-from-api=true），页面没有自造文案");

    // ---- 06 结果：五张章节卡片 + 顶部提示（AC1 口径） -----------------
    await page.goto(base, { waitUntil: "networkidle" });
    await pickActivity(page, "产业资源对接会");
    // 换成本次截图专用的主题：草稿主题取自提交表单，画面上的主题就是这次提交的内容。
    await page.locator("[data-testid='control-topic'] input").fill("产业资源对接会 · 智能制造专场（加场）");
    await clickGenerate(page);
    await page.locator("[data-testid='preview']").waitFor();
    await page.locator("[data-testid='section-risk_plan']").waitFor();
    await shot(
      page,
      "06-result-5-sections.png",
      `结果态（AC1）：五张章节卡片（议程表格 / 分工列表 / 物料清单 / 宣传节奏时间轴 / 风险预案）+ 顶部固定提示 + 每章「${copy.rewrite}」按钮`
    );

    // ---- 07 / 08 AC3：字段级红黄标记（按章节卡片元素截图） ------------
    // 各截一张卡片：07 是含 error 标记的分工列表，08 是含 warning 标记的议程表格。
    // 于是「红底只出现在 07、黄底只出现在 08」成为可断言的事实——上一版拍整页视口，
    // 两张图都混进对方的颜色且只差几十字节，等于没有证据。
    await shot(
      page,
      "07-ac3-error-marks.png",
      "AC3（红）：检查器标为 error 的问题染在对应字段上——分工列表里「洽谈区秩序」的备份人缺口（该行其它列不染色，红只在这一个格子）",
      () => page.locator("[data-testid='section-staffing']").scrollIntoViewIfNeeded(),
      "element",
      "[data-testid='section-staffing']"
    );
    await shot(
      page,
      "08-ac3-warning-marks.png",
      "AC3（黄）：检查器标为 warning 的问题染在对应字段上——议程表格里负责人写「外部嘉宾」那一格（红与黄是两组不同颜色，截图上分得清哪条必须处理）",
      () => page.locator("[data-testid='section-agenda']").scrollIntoViewIfNeeded(),
      "element",
      "[data-testid='section-agenda']"
    );

    // ---- 09 重写本节：弹窗 + 未填指令不可提交 -------------------------
    await page.locator("[data-testid='section-agenda']").scrollIntoViewIfNeeded();
    await page.locator("[data-testid='rewrite-agenda']").click();
    // TDesign 的 Dialog 走 portal，内容挂在 document.body 上：外层那个
    // data-testid='rewrite-modal' 容器自己是空的，Playwright 判它不可见。
    // 所以等待条件落在真正的弹窗节点上，而不是我们的包装层。
    await page.locator(".t-dialog").waitFor({ state: "visible" });
    await shot(
      page,
      "09-rewrite-modal-empty.png",
      `正文要求：每章「${copy.rewrite}」打开指令输入框。未填指令时提交入口 data-can-submit=false（只有一个提交入口）`,
      undefined,
      "viewport"
    );

    // ---- 10 重写本节：填了指令可提交 ----------------------------------
    await page.locator("#rewrite-instruction").fill("把开场环节压缩到 15 分钟，并补上签到引导负责人");
    await shot(
      page,
      "10-rewrite-modal-filled.png",
      "重写指令已填：提交入口变为可用，请求会带上该节 id 与指令原文（调用分节重写接口）",
      undefined,
      "viewport"
    );

    // ---- 11 重写成功：该节标上「已重写」，其它节不受影响 --------------
    await page.locator("[data-testid='rewrite-submit']").click();
    await page.locator("[data-testid='rewritten-agenda']").waitFor();
    await shot(
      page,
      "11-rewrite-done.png",
      "分节重写完成：只有该章节标上「已重写」，其它章节内容与问题不变",
      undefined,
      "viewport"
    );

    // ---- 12 去复核：入口唯一、URL 含 draft_id（AC4） -------------------
    await page.locator("[data-testid='go-review-btn']").scrollIntoViewIfNeeded();
    await shot(
      page,
      "12-go-review-draft-id.png",
      `AC4：「${copy.review}」按钮的跳转 URL 含 draft_id（按钮 data-href 与页面上的 draft id 一致，入口只有一个）`
    );

    // ---- 13 「选择已有活动」展开态 -------------------------------------
    // 4.3 要求盖住每个可点开控件的展开态。上一版只有「选中之后」的样子，
    // 而这条路径恰恰最容易漏东西：选项文案直接取活动标题，混进英文或内部 id
    // 都不会有任何断言发现。下拉是客户第一眼就会点的地方，得留图。
    await page.goto(base, { waitUntil: "networkidle" });
    await page.locator("[data-testid='plan-form']").waitFor();
    await page.locator("[data-testid='activity-select'] .t-select__wrap").click();
    await page.locator(".t-select-option").first().waitFor();
    await shot(
      page,
      "13-activity-dropdown-open.png",
      `正文要求：选择已有活动。展开态列出三条虚构活动，选项文案全是中文（客户第一眼就会点开的路径）`,
      undefined,
      "viewport"
    );
  } finally {
    await browser.close();
    await server.close();
  }

  writeFileSync(
    join(OUT_DIR, "manifest.json"),
    `${JSON.stringify(
      {
        generated_at: new Date().toISOString(),
        viewport: VIEWPORT,
        port: PORT,
        fingerprint: fingerprint(),
        shots: manifest
      },
      null,
      2
    )}\n`,
    "utf8"
  );
  console.log(`\n${manifest.length} screenshots, manifest written.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
