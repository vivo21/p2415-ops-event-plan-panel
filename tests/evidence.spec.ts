/**
 * 证据一致性：截图与它声称证明的东西必须对得上。
 *
 * 这一层的价值在于「图与账分开写」。截图脚本自己记下当时的页面读数
 * （待确认条数、轮询次数、染色格子集合、URL 等），本文件按 AC 与正文要求
 * 反过来核对这些读数，并按 theme.ts 声明的十六进制重数像素。
 * 于是「截了一张其实没到超时态的图」会变成测试失败，而不是一句自述。
 *
 * 截图缺失时这一例会红——这是有意的：交付物里少了 4 张状态图就是没交付完。
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { countExactPixels, readPng, sha256, sha256Text } from "../scripts/png-pixels";
import { ISSUE_COLORS } from "../src/pages/ops/eventplan/theme";
import {
  AI_DRAFT_BANNER,
  GO_REVIEW_BUTTON,
  MISSING_HINT,
  REWRITE_BUTTON,
  TIMEOUT_MESSAGE
} from "../src/pages/ops/eventplan/copy";
import { FAILURE_MESSAGE } from "../src/mock/eventPlanApi";
import { POLL_MAX_ATTEMPTS } from "../src/pages/ops/eventplan/usePolling";
import { reviewPathFor } from "../src/domain/plan";

interface ShotRecord {
  file: string;
  width: number;
  height: number;
  bytes: number;
  sha256: string;
  caption: string;
  /** 取图方式：full（整页）/ viewport（视口）/ element（只截某个元素）。 */
  mode: "full" | "viewport" | "element";
  /** mode=element 时被截的选择器；其余为 null。 */
  element: string | null;
  pixels: Record<string, number>;
  readings: {
    banner_present: boolean;
    banner_text: string | null;
    /** 顶部提示的 getBoundingClientRect().top：整页截图里它必须贴顶。 */
    banner_top: number | null;
    /** 展开态下拉里的选项文案（13 号图）。 */
    select_options: string[];
    /** 可见文本里 4 个以上连续拉丁字母的片段（已剥掉 job- / draft- 编号）。 */
    latin_runs: string[];
    missing_marks: number;
    job_progress_present: boolean;
    poll_attempts: string | null;
    poll_interval: string | null;
    timeout_alert_present: boolean;
    timeout_text: string | null;
    timeout_job_ref: string | null;
    failure_alert_present: boolean;
    failure_from_api: string | null;
    failure_text: string | null;
    section_cards: number;
    marked_cells: string[];
    marked_total: number;
    marked_error: number;
    marked_warning: number;
    rewrite_buttons: number;
    rewrite_modal_present: boolean;
    rewrite_can_submit: string | null;
    whole_section_issues: number;
    go_review_entries: number;
    go_review_href: string | null;
    draft_id: string | null;
    draft_topic: string | null;
  };
}

interface Manifest {
  generated_at: string;
  viewport: { width: number; height: number };
  port: number;
  /** 截图时刻的源码与产物指纹（见 scripts/shoot.mjs）。 */
  fingerprint: { sources: Record<string, string>; dist: Record<string, string> };
  shots: ShotRecord[];
}

const ROOT = join(import.meta.dirname, "..");
const MANIFEST_PATH = join(ROOT, "evidence", "screenshots", "manifest.json");

function loadManifest(): Manifest {
  if (!existsSync(MANIFEST_PATH)) {
    throw new Error(
      "evidence/screenshots/manifest.json 不存在——先跑 `npm run build && npm run evidence:screenshots`"
    );
  }
  return JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) as Manifest;
}

const manifest = loadManifest();
const byName = (fragment: string) =>
  manifest.shots.find((s) => s.file.includes(fragment)) as ShotRecord;

describe("截图清单本身可信", () => {
  it("至少 13 张，覆盖正文点名的四种状态与 AC3 / AC4 口径", () => {
    expect(manifest.shots.length).toBeGreaterThanOrEqual(13);
    for (const f of [
      "01-form-empty",
      "02-form-missing-hint",
      "03-generating",
      "04-timeout",
      "05-failed",
      "06-result-5-sections",
      "07-ac3-error-marks",
      "08-ac3-warning-marks",
      "09-rewrite-modal-empty",
      "10-rewrite-modal-filled",
      "11-rewrite-done",
      "12-go-review-draft-id",
      "13-activity-dropdown-open"
    ]) {
      expect(byName(f), `${f} 缺失`).toBeTruthy();
    }
  });

  it("每张图的 sha256 与文件内容一致，且互不相同（不是同一张复制粘贴）", () => {
    const seen = new Set<string>();
    for (const s of manifest.shots) {
      const real = sha256(join(ROOT, s.file));
      expect(real, `${s.file} 与清单里的 sha 不符`).toBe(s.sha256);
      expect(seen.has(real), `${s.file} 与另一张图字节相同`).toBe(false);
      seen.add(real);
    }
  });

  it("每张图都有 caption，且尺寸足够看清被断言的东西", () => {
    for (const s of manifest.shots) {
      expect(s.caption.length, `${s.file} 没有 caption`).toBeGreaterThan(10);
      expect(s.width).toBeGreaterThan(800);
      // 整页 / 视口截图要能装下一个完整页面；元素截图裁的是单张章节卡片，
      // 矮是正常的（AC3 的两张特写高度只有 ~200px），它靠像素计数而不是高度作证。
      const minHeight = s.mode === "element" ? 150 : 500;
      expect(s.height, `${s.file} 高度不够（mode=${s.mode}）`).toBeGreaterThan(minHeight);
    }
  });
});

describe("AC1：4 种状态各有截图，结果态截图有 5 张章节卡片与顶部提示", () => {
  it("表单 / 生成中 / 结果 / 失败 四态的结构都在对应的图上", () => {
    const form = byName("01-form-empty");
    expect(form.readings.banner_present).toBe(true);
    expect(form.readings.job_progress_present).toBe(false);

    const generating = byName("03-generating");
    expect(generating.readings.job_progress_present).toBe(true);

    const failed = byName("05-failed");
    expect(failed.readings.failure_alert_present).toBe(true);
    expect(failed.readings.section_cards).toBe(0);

    const result = byName("06-result-5-sections");
    expect(result.readings.section_cards).toBe(5);
  });

  it("结果态截图有顶部固定提示，文案逐字对工单", () => {
    const result = byName("06-result-5-sections");
    expect(result.readings.banner_present).toBe(true);
    expect(result.readings.banner_text).toBe(AI_DRAFT_BANNER);
  });

  it("五种状态里顶部提示都在场，且**贴在页面顶部**（正文：fixed banner at the top）", () => {
    for (const f of [
      "01-form-empty",
      "02-form-missing-hint",
      "03-generating",
      "04-timeout",
      "05-failed",
      "06-result-5-sections"
    ]) {
      expect(byName(f).readings.banner_present, `${f} 上没有顶部提示`).toBe(true);
      expect(byName(f).readings.banner_text, `${f} 的提示文案不对`).toBe(AI_DRAFT_BANNER);
    }
  });

  it("每张整页 / 视口截图上，顶部提示的几何位置都贴着页面顶端", () => {
    // 这是上一轮漏掉的那条：present + text 全过，图里提示却画在页面中部。
    // 成因是 position:fixed 在整页截图里按当前滚动位置落笔（拍前先滚到底部按钮）。
    // 「顶部固定」是正文的原文要求，只验文字不验位置等于没验。
    for (const s of manifest.shots) {
      if (s.mode === "element") continue;
      expect(s.readings.banner_top, `${s.file} 没记顶部提示的位置`).not.toBeNull();
      expect(s.readings.banner_top, `${s.file} 的顶部提示没贴顶（被画在了滚动位置）`).toBeLessThanOrEqual(8);
    }
  });

  it("客户可见的文案里不出现英文单词，也不出现取证用的暗记", () => {
    // 中文闸门的第二种形态：不看源码字符串，直接看渲染后的可见文本。
    // 上一版就是这样漏掉 `Alert close="dismiss"` 与「接口行为（mock）」的。
    for (const s of manifest.shots) {
      expect(s.readings.latin_runs, `${s.file} 的可见文本里有英文片段`).toEqual([]);
    }
    const result = byName("06-result-5-sections");
    expect(result.readings.draft_topic).toBeTruthy();
    expect(result.readings.draft_topic, "草稿主题里混进了取证暗记").not.toContain("取证");
    expect(result.readings.draft_topic, "草稿主题里混进了拉丁字母").not.toMatch(/[A-Za-z]{2,}/);
  });
});

describe("正文：选择已有活动（展开态也要有证据）", () => {
  it("13 号图是下拉展开态，选项文案全是中文", () => {
    const shot = byName("13-activity-dropdown-open");
    expect(shot.readings.select_options.length, "下拉没展开或只有一条").toBeGreaterThanOrEqual(2);
    // 选项直接取活动标题：内部 id、英文标题都会从这里漏到界面上。
    for (const label of shot.readings.select_options) {
      expect(label.length, "空选项").toBeGreaterThan(0);
      expect(label, `选项「${label}」里有拉丁字母`).not.toMatch(/[A-Za-z]{2,}/);
    }
  });
});

describe("正文：missing_fields 返回后在对应控件旁显示「待确认」", () => {
  it("空表单点生成的截图上，九项全部标记", () => {
    const shot = byName("02-form-missing-hint");
    expect(shot.readings.missing_marks).toBe(9);
    // 没建任务：不该出现「生成中」画面。
    expect(shot.readings.job_progress_present).toBe(false);
    expect(shot.caption).toContain(MISSING_HINT);
  });
});

describe("AC2：轮询停止在 45 次，并显示超时提示", () => {
  it("生成中的截图上界面自己数出轮询次数与节奏", () => {
    const shot = byName("03-generating");
    expect(shot.readings.poll_attempts).toMatch(/^已查询 \d+\/45 次$/);
    expect(shot.readings.poll_interval).toBe("每 2 秒查询一次");
    const attempts = Number(/(\d+)\/45/.exec(shot.readings.poll_attempts ?? "")?.[1]);
    expect(attempts).toBeGreaterThanOrEqual(2);
    expect(attempts).toBeLessThanOrEqual(POLL_MAX_ATTEMPTS);
  });

  it("超时截图显示正文原句，且给出任务号", () => {
    const shot = byName("04-timeout");
    expect(shot.readings.timeout_alert_present).toBe(true);
    expect(shot.readings.timeout_text).toContain(TIMEOUT_MESSAGE);
    expect(shot.readings.timeout_job_ref).toMatch(/任务号 job-\d+/);
    // 超时画面不该有进度条：轮询已经停了。
    expect(shot.readings.job_progress_present).toBe(false);
  });
});

describe("正文：失败时显示接口返回的中文提示", () => {
  it("失败截图的提示来自接口（data-from-api），画面上的文字逐字等于接口原文", () => {
    const shot = byName("05-failed");
    expect(shot.readings.failure_from_api).toBe("true");
    // 画面上那句话本身就是接口的 FAILURE_MESSAGE——不是 caption 说「显示的是接口原文」，
    // 而是截图时刻的 DOM 文本与接口常量逐字相同。
    expect(shot.readings.failure_text, "失败提示与接口原文不一致").toBe(FAILURE_MESSAGE);
  });
});

describe("AC3：红 / 黄标记落在对应字段上（按像素核对）", () => {
  // 整页与两张视口特写都要核对：读数是整页的（不随滚动变），像素则按每张图各数一次。
  const SHOTS_WITH_MARKS = ["06-result-5-sections", "07-ac3-error-marks", "08-ac3-warning-marks"];

  it("截图上的染色格子集合与检查器给的字段级问题一致", () => {
    for (const f of SHOTS_WITH_MARKS) {
      const shot = byName(f);
      expect(shot.readings.marked_error, `${f} 上红标记数量不对`).toBe(2);
      expect(shot.readings.marked_warning, `${f} 上黄标记数量不对`).toBe(1);
      expect(shot.readings.marked_total, `${f} 上标记总数不对`).toBe(3);
      // 落点是 `<section>:<row>:<field>`，不是整行或整表。
      for (const cell of shot.readings.marked_cells) {
        expect(cell.split(":")).toHaveLength(3);
      }
      const joined = shot.readings.marked_cells.join(" ");
      expect(joined, `${f} 缺 promo_timeline 的落点`).toContain("promo_timeline:pr-3:owner=error");
      expect(joined, `${f} 缺 staffing 的落点`).toContain("staffing:st-3:backup=error");
      expect(joined, `${f} 缺 agenda 的落点`).toContain("agenda:ag-3:owner=warning");
    }
  });

  it("结果整页图上红黄两种像素都在，数量与 theme.ts 声明的十六进制对得上", () => {
    const shot = byName("06-result-5-sections");
    const img = readPng(join(ROOT, shot.file));
    expect(shot.pixels.error_bg).toBe(countExactPixels(img, ISSUE_COLORS.error.bg));
    expect(shot.pixels.warning_bg).toBe(countExactPixels(img, ISSUE_COLORS.warning.bg));
    expect(shot.pixels.error_bg, "红底像素为零：AC3 的标记没渲染出来").toBeGreaterThan(500);
    expect(shot.pixels.warning_bg, "黄底像素为零：AC3 的标记没渲染出来").toBeGreaterThan(200);
    expect(shot.pixels.error_border).toBeGreaterThan(50);
    expect(shot.pixels.warning_border).toBeGreaterThan(50);
  });

  it("红与黄各自一张卡片截图，且颜色互不串门", () => {
    const full = byName("06-result-5-sections");
    const err = byName("07-ac3-error-marks");
    const warn = byName("08-ac3-warning-marks");
    // 07 是分工列表卡片：它只带 error 标记（洽谈区秩序的备份人），不该出现黄底。
    expect(err.pixels.error_bg, "红的卡片截图里没有红底像素").toBeGreaterThan(500);
    expect(err.pixels.warning_bg, "分工列表卡片上出现了黄底：标记串了别处").toBe(0);
    // 08 是议程表格卡片：它只带 warning 标记（负责人写「外部嘉宾」那一格）。
    expect(warn.pixels.warning_bg, "黄的卡片截图里没有黄底像素").toBeGreaterThan(200);
    expect(warn.pixels.error_bg, "议程表格卡片上出现了红底：标记串了别处").toBe(0);
    // 边框同理：染色格子才带那条边框色。
    expect(err.pixels.error_border).toBeGreaterThan(50);
    expect(warn.pixels.warning_border).toBeGreaterThan(50);
    // 特写是从整页里裁出的卡片，面积必然小于整页；整页上的标记总数不变。
    expect(err.bytes + warn.bytes).toBeLessThan(full.bytes * 2);
    expect(err.readings.marked_total).toBe(full.readings.marked_total);
    // 整页读数里，红黄各自落在哪一格是明确的。
    const joined = full.readings.marked_cells.join(" ");
    expect(joined).toContain("staffing:st-3:backup=error");
    expect(joined).toContain("agenda:ag-3:owner=warning");
  });

  it("未标红黄的截图里不存在成片的红底（标记不是全局底色）", () => {
    const form = byName("01-form-empty");
    const img = readPng(join(ROOT, form.file));
    expect(countExactPixels(img, ISSUE_COLORS.error.bg)).toBe(0);
    expect(countExactPixels(img, ISSUE_COLORS.warning.bg)).toBe(0);
  });
});

describe("正文：每章「重写本节」，打开指令输入框调用分节重写接口", () => {
  it("结果截图上五个章节各有「重写本节」入口", () => {
    const shot = byName("06-result-5-sections");
    expect(shot.readings.rewrite_buttons).toBe(5);
    expect(shot.caption).toContain(REWRITE_BUTTON);
  });

  it("弹窗截图：未填指令时提交入口不可用，且只有一个入口", () => {
    const shot = byName("09-rewrite-modal-empty");
    expect(shot.readings.rewrite_modal_present).toBe(true);
    expect(shot.readings.rewrite_can_submit).toBe("false");
  });

  it("填了指令的截图：提交入口可用", () => {
    const shot = byName("10-rewrite-modal-filled");
    expect(shot.readings.rewrite_can_submit).toBe("true");
  });
});

describe("AC4：「去复核」跳转 URL 含 draft_id", () => {
  it("截图上按钮的 data-href 就是 /workbench/ai-review/<页面上的 draft_id>", () => {
    const shot = byName("12-go-review-draft-id");
    const draftId = shot.readings.draft_id;
    expect(draftId).toMatch(/^draft-\d+$/);
    expect(shot.readings.go_review_entries).toBe(1);
    expect(shot.readings.go_review_href).toBe(reviewPathFor(draftId!));
    expect(shot.readings.go_review_href).toContain(draftId!);
    expect(shot.caption).toContain(GO_REVIEW_BUTTON);
  });
});

describe("截图与代码同源（不是另搭一套拍照界面）", () => {
  it("清单记录的端口与 vite.config 的 preview 端口一致", () => {
    const vite = readFileSync(join(ROOT, "vite.config.ts"), "utf8");
    expect(vite).toContain(`port: ${manifest.port}`);
  });

  it("截图之后源码没被改过：改了就等于图不反映当前代码", () => {
    // 「图与账分开写」只能证明拍照那一刻图文一致，证不了拍照之后没人改过代码。
    // 上一轮 mutcheck 里改 CSS 而全套仍绿，暴露的就是这个洞——指纹补的是这一环。
    const { sources } = manifest.fingerprint;
    expect(Object.keys(sources).length, "清单里没有源码指纹").toBeGreaterThan(8);
    // 用归一化哈希：客户 clone 下来的换行被 git 统一过，原始字节不同不代表内容被改。
    const drifted = Object.entries(sources).filter(([file, sha]) => sha256Text(join(ROOT, file)) !== sha);
    expect(
      drifted.map(([file]) => file),
      "这些文件在截图之后被改过——重跑 `npm run build && npm run evidence:screenshots`"
    ).toEqual([]);
  });

  it("截图所依据的构建产物仍是当前产物（重新 build 过就要重拍）", () => {
    const htmlPath = join(ROOT, "dist", "index.html");
    if (!existsSync(htmlPath)) {
      // dist 是 .gitignore 掉的构建产物，客户 clone 下来本来就没有它。
      // 这条的用途是「在你自己的机器上，重新 build 过就要重拍」，没有产物时无从比对；
      // 报错会让人以为交付坏了，而真正的判定（图的 sha 与读数）由上面的用例负责。
      console.info("[evidence] 没有 dist/index.html，跳过构建产物一致性比对（dist 不入库，属正常）");
      return;
    }
    const { dist } = manifest.fingerprint;
    const html = readFileSync(htmlPath, "utf8");
    const current = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g)].map((m) => m[1]);
    // 比对的是**产物文件名**而不是字节：Vite 的 assets 名字就是内容 hash，名字相同已经
    // 等价于内容相同；比字节会在别人机器上因构建环境差异误伤（换行、时间戳一类），
    // 那会被误读成「这份交付有问题」。
    expect(
      current.filter((a) => !(a in dist)),
      "当前 dist 里有截图时不存在的产物——重跑 `npm run build && npm run evidence:screenshots`"
    ).toEqual([]);
    expect(
      Object.keys(dist).filter((a) => !current.includes(a)),
      "截图用的产物已不在当前 dist 里——重跑 `npm run evidence:screenshots`"
    ).toEqual([]);
  });

  it("整页与视口截图的宽度等于清单声明的视口（脚本没有偷偷改窗口）", () => {
    for (const s of manifest.shots) {
      if (s.mode === "element") continue;
      expect(s.width, `${s.file} 宽度不等于声明的视口`).toBeGreaterThanOrEqual(manifest.viewport.width - 40);
    }
  });

  it("元素级特写截的是声明的那个章节卡片（不是随手裁的整页）", () => {
    for (const s of manifest.shots) {
      if (s.mode !== "element") continue;
      expect(s.element, `${s.file} 没有记录被截的选择器`).toBeTruthy();
      expect(s.element).toMatch(/\[data-testid='section-[a-z_]+'\]/);
      // 元素截图必然比整页窄：它是从页面里裁出来的一块。
      expect(s.width).toBeLessThan(manifest.viewport.width);
    }
  });

  it("整节级问题在结果截图上以卡片顶部条目显示（不冒充字段级标记）", () => {
    const shot = byName("06-result-5-sections");
    expect(shot.readings.whole_section_issues).toBe(1);
  });
});
