/**
 * 右侧预览：按章节分卡片只读展示，检查器问题以红 / 黄标在**对应字段**上。
 *
 * AC3 的证明形状：每个单元格带 `data-cell="<section>:<row>:<field>"` 与
 * `data-issue-level`。测试因此能同时断言三件事——
 *   1. 有 error 的那个格子 level 是 error（不是整行、不是整表）；
 *   2. 同行其它格子没有被连带染色（标记没有失准扩散）；
 *   3. 同列其它行也没有被连带染色。
 * 只断言「页面上有红色」的话，把标记画在表头上也能过，那就不算 AC3。
 *
 * 只读：正文写的是「只读展示」。所以没有 contentEditable、没有输入框，
 * 修改只能走「重写本节」，与复核流程的分工一致。
 */
import { Button } from "tdesign-react";
import {
  COLUMN_LABELS,
  SECTION_COLUMNS,
  countByLevel,
  dominantLevel,
  issuesOf,
  type DraftSection,
  type LintIssue,
  type SectionId
} from "../../../domain/plan";
import { REWRITE_BUTTON } from "./copy";

export interface SectionPreviewProps {
  section: DraftSection;
  issues: readonly LintIssue[];
  onRewrite: (sectionId: SectionId) => void;
  /** 重写进行中的章节 id；该卡片的按钮置灰，防止连点排队。 */
  rewritingSectionId: SectionId | null;
}

export function SectionPreview({
  section,
  issues,
  onRewrite,
  rewritingSectionId
}: SectionPreviewProps) {
  const columns = SECTION_COLUMNS[section.section_id];
  const sectionIssues = issues.filter((i) => i.section_id === section.section_id);
  const counts = countByLevel(sectionIssues);
  const fieldIssues = sectionIssues.filter((i) => i.row_id !== "" || i.field !== "");
  const wholeSectionIssues = sectionIssues.filter((i) => i.row_id === "" && i.field === "");
  const rewriting = rewritingSectionId === section.section_id;

  return (
    <section
      className="section-card"
      data-testid={`section-${section.section_id}`}
      data-section-id={section.section_id}
      data-error-count={counts.error}
      data-warning-count={counts.warning}
    >
      <header className="section-card__head">
        <h3 className="section-card__title">{section.title}</h3>
        <div className="section-card__badges">
          {counts.error > 0 ? (
            <span className="section-card__badge section-card__badge--error" data-testid={`badge-error-${section.section_id}`}>
              必须处理 {counts.error}
            </span>
          ) : null}
          {counts.warning > 0 ? (
            <span className="section-card__badge section-card__badge--warning" data-testid={`badge-warning-${section.section_id}`}>
              建议处理 {counts.warning}
            </span>
          ) : null}
          {section.rewritten_at ? (
            <span className="section-card__badge section-card__badge--rewritten" data-testid={`rewritten-${section.section_id}`}>
              已重写
            </span>
          ) : null}
        </div>
        <Button
          variant="outline"
          size="small"
          disabled={rewriting}
          onClick={() => onRewrite(section.section_id)}
          data-testid={`rewrite-${section.section_id}`}
          // 计数靠这个专用属性，不能靠 `[data-testid^='rewrite-']`：弹窗自己的
          // rewrite-modal / rewrite-submit / rewrite-instruction 等同前缀，弹窗一开
          // 就能把「章节入口 5 个」数成 11 个（本单第三次栽在前缀撞名上）。
          data-rewrite-entry="true"
        >
          {REWRITE_BUTTON}
        </Button>
      </header>

      {/* 整节级问题：没有具体单元格可挂，就在卡片顶部列出。 */}
      {wholeSectionIssues.length > 0 ? (
        <ul className="section-card__section-issues">
          {wholeSectionIssues.map((issue) => (
            <li
              key={issue.issue_id}
              className={`section-card__section-issue section-card__section-issue--${issue.level}`}
              // testid 不能以 `section-` 开头：章节卡片本身用的正是这个前缀，撞名之后
              // 「章节数 == 5」这种断言会把问题条目也数进去。
              data-testid={`whole-issue-${issue.issue_id}`}
              data-issue-level={issue.level}
            >
              {issue.message}
            </li>
          ))}
        </ul>
      ) : null}

      <table className={"section-card__table" + (section.kind === "timeline" ? " section-card__table--timeline" : "")}>
        <thead>
          <tr>
            {columns.map((col) => (
              <th key={col} className="section-card__th">
                {COLUMN_LABELS[col] ?? col}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {section.rows.map((row) => (
            <tr key={row.id} data-testid={`row-${section.section_id}-${row.id}`}>
              {columns.map((col) => {
                const cellIssues = issuesOf(issues, section.section_id, row.id, col);
                const level = dominantLevel(cellIssues);
                // 染色只由 class 决定（颜色写在 event-plan.css），组件不写 inline style：
                // 否则同一份颜色有两个来源，改了 CSS 而 inline 还在，截图就会和
                // theme.ts 的声明对不上。theme-parity.spec 负责核对 CSS 与 theme.ts。
                return (
                  <td
                    key={col}
                    className={
                      "section-card__cell" +
                      (level ? ` section-card__cell--${level}` : "") +
                      (section.kind === "timeline" && col === "date" ? " section-card__cell--timeline-date" : "")
                    }
                    data-cell={`${section.section_id}:${row.id}:${col}`}
                    data-row-id={row.id}
                    data-field={col}
                    data-issue-level={level ?? "none"}
                    title={cellIssues.map((i) => i.message).join("；") || undefined}
                  >
                    <span
                      className="section-card__value"
                      data-testid={`cell-${section.section_id}-${row.id}-${col}`}
                      data-empty={String(row[col]) === "" ? "true" : "false"}
                    >
                      {formatCell(row[col])}
                    </span>
                    {level ? (
                      <ul className="section-card__cell-issues">
                        {cellIssues.map((issue) => (
                          <li key={issue.issue_id} data-testid={`issue-${issue.issue_id}`}>
                            {issue.message}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>

      {fieldIssues.length === 0 && wholeSectionIssues.length === 0 ? (
        <p className="section-card__clean" data-testid={`clean-${section.section_id}`}>
          本节未发现问题
        </p>
      ) : null}
    </section>
  );
}

/**
 * 空值显示成「待补」而不是留白：留白在截图里分不清是「没有这一项」还是
 * 「渲染丢了」。空字符串与 undefined 都归到这一个写法。
 */
function formatCell(value: string | number | undefined): string {
  if (value === undefined || value === null || String(value).trim() === "") return "待补";
  return String(value);
}

/** 测试用：把页面上所有被染色的单元格收集成 `<section>:<row>:<field>` 列表。 */
export function markedCells(root: HTMLElement): { cell: string; level: string }[] {
  return Array.from(root.querySelectorAll<HTMLElement>("[data-cell]"))
    .filter((td) => td.dataset.issueLevel && td.dataset.issueLevel !== "none")
    .map((td) => ({ cell: td.dataset.cell!, level: td.dataset.issueLevel! }));
}

/** 测试用：某个单元格当前的染色级（没有这个格子回 null）。 */
export function cellLevel(root: HTMLElement, cellKey: string): string | null {
  const td = root.querySelector<HTMLElement>(`[data-cell='${cellKey}']`);
  return td ? (td.dataset.issueLevel ?? null) : null;
}
