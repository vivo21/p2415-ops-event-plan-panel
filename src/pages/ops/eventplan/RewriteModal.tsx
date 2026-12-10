/**
 * 「重写本节」弹窗：正文要求按钮打开指令输入框并调用分节重写接口。
 *
 * 沿用 2379 的教训：Dialog 的 footer 只放这一个提交按钮。TDesign 默认 footer
 * 自带「确认」，如果保留它就会出现第二个提交入口，空指令可以绕过按钮的禁用直接
 * 发出去——测试用 submitPathCount 断言入口只有一个。
 *
 * 指令为空时按钮 disabled，且 submit() 内部再挡一次：只靠 disabled 的按钮挡不住
 * 键盘 Enter 或程序化点击。接口侧还有一道 422（见 mock/eventPlanApi.ts），
 * 三道闸各自可测。
 */
import { useEffect, useState } from "react";
import { Button, Dialog, Textarea } from "tdesign-react";
import { SECTION_TITLES, type SectionId } from "../../../domain/plan";
import { REWRITE_BUTTON, rewriteModalTitle } from "./copy";

export interface RewriteModalProps {
  sectionId: SectionId | null;
  onCancel: () => void;
  onSubmit: (sectionId: SectionId, instruction: string) => void;
  /** 接口回传的中文错误（422 等）；null 表示当前无错。 */
  error: string | null;
  /** 请求在途：按钮置灰，避免连点排队。 */
  submitting: boolean;
}

export function RewriteModal({ sectionId, onCancel, onSubmit, error, submitting }: RewriteModalProps) {
  const [instruction, setInstruction] = useState("");
  const canSubmit = sectionId !== null && instruction.trim() !== "" && !submitting;

  // 换一节重开弹窗时，上一节的指令不能残留。
  useEffect(() => {
    setInstruction("");
  }, [sectionId]);

  useEffect(() => {
    if (!sectionId) return;
    const node = document.getElementById("rewrite-instruction");
    if (node) node.focus();
  }, [sectionId]);

  if (!sectionId) return null;

  function submit() {
    if (!canSubmit || !sectionId) return;
    onSubmit(sectionId, instruction.trim());
  }

  return (
    <div className="rewrite-modal" data-testid="rewrite-modal" data-section-id={sectionId}>
      <Dialog
        visible
        header={rewriteModalTitle(SECTION_TITLES[sectionId])}
        onClose={onCancel}
        footer={
          <div className="rewrite-modal__actions">
            <Button tag="button" variant="text" onClick={onCancel} data-testid="rewrite-cancel">
              取消
            </Button>
            <Button
              tag="button"
              theme="primary"
              disabled={!canSubmit}
              onClick={submit}
              data-testid="rewrite-submit"
              data-can-submit={canSubmit ? "true" : "false"}
            >
              {REWRITE_BUTTON}
            </Button>
          </div>
        }
      >
        <p className="rewrite-modal__intro" data-testid="rewrite-target">
          目标章节：{SECTION_TITLES[sectionId]}
        </p>
        <div className="rewrite-modal__field">
          <label className="rewrite-modal__label" htmlFor="rewrite-instruction">
            重写指令（必填）
          </label>
          <Textarea
            id="rewrite-instruction"
            value={instruction}
            rows={4}
            data-testid="rewrite-instruction"
            onChange={(value: string) => setInstruction(value)}
          />
          {canSubmit ? null : (
            <p className="rewrite-modal__hint" data-testid="rewrite-hint">
              请填写重写指令
            </p>
          )}
          {error ? (
            <p className="rewrite-modal__error" data-testid="rewrite-error" data-api-error="true">
              {error}
            </p>
          ) : null}
        </div>
      </Dialog>
    </div>
  );
}

/** 测试用：提交入口数量（必须恰好 1，否则存在旁路）。 */
export function rewriteSubmitPathCount(root: HTMLElement): number {
  return root.querySelectorAll("[data-testid='rewrite-submit']").length;
}
