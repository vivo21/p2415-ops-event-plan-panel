/**
 * 左侧需求表单（正文：选择已有活动或手动填写九项）。
 *
 * 「待确认」标记的位置与触发方式：
 * - 位置在**对应控件旁边**（正文原话）。每个控件外套一层 `field` 容器，标记渲染
 *   在同一容器里，测试用 `missingMarkBelongsToField()` 证明标记和控件属于同一个
 *   字段——把提示集中列在表单顶部也能「显示」，但那不是「对应控件旁」。
 * - 触发只认接口回传的 `missingFields`。组件自己不判断哪个字段必填，否则两边必填
 *   规则一旦漂移，界面上的「待确认」就不再是接口说的那一个。
 *
 * 控件选型：九项用 Input / InputNumber / DatePicker / Select。TDesign 1.19 的
 * 这些组件不接受 `id` prop（各自的 type.d.ts 里没有这一项），所以标签用
 * `<label>` 包裹控件做隐式关联，而不是 `htmlFor` + `id`。
 */
import { DatePicker, Input, InputNumber, Select } from "tdesign-react";
import { FORM_FIELD_LABELS, type FormFieldId, type PlanFormValue } from "../../../domain/plan";
import { MISSING_HINT } from "./copy";

export interface PlanFormProps {
  value: PlanFormValue;
  /** 接口 createGenerateJob 回传的 missing_fields；未提交过生成时为空数组。 */
  missingFields: readonly FormFieldId[];
  onChange: (next: PlanFormValue) => void;
  /** 「类型」的候选（虚构）。真接口应提供字典，这里先内置。 */
  activityTypes: readonly string[];
  /** 手动填写入口：清空后逐项填。 */
  onClearActivity: () => void;
  /** 生成进行中不许改需求，避免「表单显示 A、草稿按 B 生成」。 */
  disabled: boolean;
}

export function PlanForm({
  value,
  missingFields,
  onChange,
  activityTypes,
  onClearActivity,
  disabled
}: PlanFormProps) {
  const missing = new Set(missingFields);

  function set<K extends FormFieldId>(key: K, next: string) {
    onChange({ ...value, [key]: next });
  }

  /** 字段容器：标签 + 控件 + 「待确认」，三者同容器是这条要求的证据形状。 */
  function field(id: FormFieldId, control: JSX.Element): JSX.Element {
    const isMissing = missing.has(id);
    return (
      <div
        className={"plan-form__field" + (isMissing ? " plan-form__field--missing" : "")}
        data-testid={`field-${id}`}
        data-missing={isMissing ? "true" : "false"}
      >
        <label className="plan-form__control-label">
          <span className="plan-form__label">{FORM_FIELD_LABELS[id]}</span>
          <span className="plan-form__control" data-testid={`control-${id}`}>
            {control}
          </span>
        </label>
        {isMissing ? (
          <p
            className="plan-form__missing"
            data-testid={`missing-${id}`}
            data-missing-mark="true"
          >
            {MISSING_HINT}
          </p>
        ) : null}
      </div>
    );
  }

  const items: { id: FormFieldId; render: () => JSX.Element }[] = [
    {
      id: "topic",
      render: () => (
        <Input
          value={value.topic}
          disabled={disabled}
          status={missing.has("topic") ? "error" : "default"}
          onChange={(v: string) => set("topic", v)}
        />
      )
    },
    {
      id: "activity_type",
      render: () => (
        <Select
          value={value.activity_type}
          disabled={disabled}
          options={activityTypes.map((t) => ({ value: t, label: t }))}
          onChange={(v: unknown) => set("activity_type", String(v ?? ""))}
        />
      )
    },
    {
      id: "objective",
      render: () => (
        <Input
          value={value.objective}
          disabled={disabled}
          status={missing.has("objective") ? "error" : "default"}
          onChange={(v: string) => set("objective", v)}
        />
      )
    },
    {
      id: "audience",
      render: () => (
        <Input
          value={value.audience}
          disabled={disabled}
          status={missing.has("audience") ? "error" : "default"}
          onChange={(v: string) => set("audience", v)}
        />
      )
    },
    {
      id: "expected_attendance",
      render: () => (
        <InputNumber
          value={value.expected_attendance === "" ? undefined : Number(value.expected_attendance)}
          disabled={disabled}
          min={0}
          theme="normal"
          onChange={(v: unknown) =>
            set("expected_attendance", v === null || v === undefined ? "" : String(v))
          }
        />
      )
    },
    {
      id: "start_at",
      render: () => (
        <DatePicker
          value={value.start_at}
          disabled={disabled}
          // allowInput 默认为 false：不加它，控件里的手输路径整条不存在（input 是
          // readonly），「时间」这一项就只能点日历面板。加了之后键入 + 回车提交，
          // 实测 jsdom 与真实浏览器都走这条路。
          allowInput
          format="YYYY-MM-DD HH:mm"
          enableTimePicker
          onChange={(v: unknown) => set("start_at", String(v ?? ""))}
        />
      )
    },
    {
      id: "venue",
      render: () => (
        <Input
          value={value.venue}
          disabled={disabled}
          status={missing.has("venue") ? "error" : "default"}
          onChange={(v: string) => set("venue", v)}
        />
      )
    },
    {
      id: "guests",
      render: () => (
        <Input
          value={value.guests}
          disabled={disabled}
          status={missing.has("guests") ? "error" : "default"}
          onChange={(v: string) => set("guests", v)}
        />
      )
    },
    {
      id: "constraints",
      render: () => (
        <Input
          value={value.constraints}
          disabled={disabled}
          status={missing.has("constraints") ? "error" : "default"}
          onChange={(v: string) => set("constraints", v)}
        />
      )
    }
  ];

  return (
    <div className="plan-form" data-testid="plan-form">
      <div className="plan-form__head">
        <span className="plan-form__title">活动需求</span>
        <button
          type="button"
          className="plan-form__clear"
          onClick={onClearActivity}
          disabled={disabled}
          data-testid="clear-activity"
        >
          手动填写
        </button>
      </div>
      <div className="plan-form__grid">
        {items.map((item) => (
          <div key={item.id} className="plan-form__row" data-testid={`form-item-${item.id}`}>
            {field(item.id, item.render())}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * 测试用：「待确认」标记落在几个字段上。
 *
 * 数的是 `data-missing-mark` 而不是 `[data-testid^='missing-']`：页面上还有一个
 * 「有 N 项待确认」的汇总提示，它的 testid 也以 `missing-` 开头，用前缀选会把汇总
 * 也数进去，九项就变成十项。专用属性让锚点只有一种可能。
 */
export function missingMarkCount(root: HTMLElement): number {
  return root.querySelectorAll("[data-missing-mark='true']").length;
}

/** 测试用：某个字段的「待确认」是否就在该字段的容器里（而不是页面别处）。 */
export function missingMarkBelongsToField(root: HTMLElement, fieldId: FormFieldId): boolean {
  const field = root.querySelector(`[data-testid='field-${fieldId}']`);
  if (!field) return false;
  return field.querySelector(`[data-testid='missing-${fieldId}']`) !== null;
}
