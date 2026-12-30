import { type ChangeEvent, type ReactNode, useId, useState } from "react";
import type { z } from "zod";
import type { Form } from "../core/createForm";
import type {
  ArrayFieldPath,
  FieldPath,
  FieldValue,
  PathDepth,
} from "../core/fieldPath";
import {
  checkboxProps,
  dateInputProps,
  hasFieldError,
  numberToInputText,
  parseNumberText,
  selectProps,
  textInputProps,
} from "./inputProps";
import { type FieldFormApi, type UseFieldReturn, useField } from "./useField";
import { useUnreadableText } from "./useUnreadableText";

// The paths a bound component accepts for a given `form` prop: when the form
// carries its schema (a real Form<TSchema>), `path` narrows to the schema's
// FieldPath union — a typo'd path is a compile error, matching useField's
// typed overloads. Template-literal paths with a numeric hole
// (`users.${index}.email`) are part of that union, so dynamic array rows
// still typecheck. A bare structural FieldFormApi keeps plain string paths.
// The form's own depth budget (createForm's `pathDepth`, default 9) is
// recovered alongside the schema, so a widened form widens its bound
// components' paths too.
export type PathsOf<F extends FieldFormApi> = F extends Form<
  infer TSchema extends z.ZodType,
  infer D extends PathDepth
>
  ? FieldPath<z.input<TSchema>, D>
  : string;

// The subset of a form's paths whose VALUE a control can hold: TextField
// takes string-valued paths, NumberField number-valued ones, and so on.
// Before this filter `<TextField path="age" />` on a z.number() compiled
// and stored the string "42", failing validation at submit, while the
// lower-level `textInputProps(useField(form, "age"))` had always been a
// compile error; the beginner API was less safe than the expert one.
// Distributes over the FieldPath union and keeps the paths whose
// FieldValue is assignable to V (V always includes null | undefined, so
// optional and nullable fields qualify). A bare FieldFormApi keeps plain
// string paths, as PathsOf does.
export type PathsAccepting<F extends FieldFormApi, V> = F extends Form<
  infer TSchema extends z.ZodType,
  infer D extends PathDepth
>
  ? PathsWhereValue<z.input<TSchema>, FieldPath<z.input<TSchema>, D>, V>
  : string;

type PathsWhereValue<Values, P extends string, V> = P extends unknown
  ? FieldValue<Values, P> extends V
    ? P
    : never
  : never;

// The form-level spelling of the core's ArrayFieldPath: the paths a
// `form` prop's array ops and useFieldArray accept (variable-length arrays,
// optional/nullable included, tuples excluded). For a component that takes
// a form and an array path, the way PathsOf serves one taking any path. A
// bare FieldFormApi keeps plain string paths.
export type ArrayPathsOf<F extends FieldFormApi> = F extends Form<
  infer TSchema extends z.ZodType,
  infer D extends PathDepth
>
  ? ArrayFieldPath<z.input<TSchema>, D>
  : string;

// The string values a select at `path` may hold: the field's own literal
// union for an enum (so an option outside z.enum([...]) is a compile
// error at the option), plain string for a free z.string(), and any
// string for a bare FieldFormApi.
export type SelectValueAt<
  F extends FieldFormApi,
  P extends string,
> = F extends Form<infer TSchema extends z.ZodType, infer D extends PathDepth>
  ? P extends FieldPath<z.input<TSchema>, D>
    ? Extract<NonNullable<FieldValue<z.input<TSchema>, P>>, string>
    : string
  : string;

// Structural stand-in for React.Ref<T>: accepts useRef objects and callback
// refs (including React 19 cleanup-returning ones — any return type is
// assignable to a void-returning signature). Declared structurally instead of
// as React.Ref so it unifies even when the consumer resolves a different
// @types/react copy than the library.
export type FieldRef<T> =
  | ((instance: T | null) => void)
  | Readonly<{ current: T | null }>
  | null;

// The chrome every bound field renders: wrapper, optional label, the
// control, and the error line. `wrapLabel` puts the control INSIDE the
// label (the checkbox layout: box, then text) instead of after a preceding
// sibling label. One component so an a11y change lands everywhere at once.
type FieldShellProps = Readonly<{
  id: string;
  errorId: string;
  label: ReactNode | undefined;
  error: readonly string[] | undefined;
  wrapLabel?: boolean;
  children: ReactNode;
}>;

// Shared id wiring for every bound field: a stable control id, the error
// line's id derived from it, and the aria-describedby value — set only
// while an error shows, so assistive tech is never pointed at a node that
// isn't rendered.
const useFieldA11y = (
  error: readonly string[] | undefined,
): Readonly<{ id: string; errorId: string; describedBy: string | undefined }> => {
  const id = useId();
  const errorId = `${id}-error`;
  return {
    id,
    errorId,
    describedBy: hasFieldError(error) ? errorId : undefined,
  };
};

// role="alert" announces the message to assistive tech when it appears; the
// id lets the input point at it via aria-describedby.
const ErrorText = ({
  id,
  error,
}: Readonly<{ id: string; error: readonly string[] | undefined }>) =>
  hasFieldError(error) ? (
    <span className="zf-error" id={id} role="alert">
      {error?.[0]}
    </span>
  ) : null;

const FieldShell = ({
  id,
  errorId,
  label,
  error,
  wrapLabel,
  children,
}: FieldShellProps) => (
  <div className="zf-field">
    {wrapLabel === true && label !== undefined ? (
      <label htmlFor={id} className="zf-label">
        {children} {label}
      </label>
    ) : (
      <>
        {label !== undefined ? (
          <label htmlFor={id} className="zf-label">
            {label}
          </label>
        ) : null}
        {children}
      </>
    )}
    <ErrorText id={errorId} error={error} />
  </div>
);

export type TextFieldProps<F extends FieldFormApi = FieldFormApi> = Readonly<{
  form: F;
  path: PathsAccepting<F, string | null | undefined>;
  label?: ReactNode;
  placeholder?: string;
  type?: "text" | "password" | "email" | "url" | "tel";
  autoComplete?: string;
  ref?: FieldRef<HTMLInputElement>;
}>;

export const TextField = <F extends FieldFormApi>({
  form,
  path,
  label,
  placeholder,
  type = "text",
  autoComplete,
  ref,
}: TextFieldProps<F>) => {
  const field = useField<string | null | undefined>(form, path);
  const a11y = useFieldA11y(field.error);
  return (
    <FieldShell
      id={a11y.id}
      errorId={a11y.errorId}
      label={label}
      error={field.error}
    >
      <input
        id={a11y.id}
        ref={ref}
        {...textInputProps(field)}
        type={type}
        placeholder={placeholder}
        autoComplete={autoComplete}
        aria-describedby={a11y.describedBy}
      />
    </FieldShell>
  );
};

export type DateFieldProps<F extends FieldFormApi = FieldFormApi> = Readonly<{
  form: F;
  path: PathsAccepting<F, Date | null | undefined>;
  label?: ReactNode;
  min?: string;
  max?: string;
  ref?: FieldRef<HTMLInputElement>;
}>;

// <input type="date"> holds Date-typed state: display and parsing go
// through the shared dateInputProps rules (local calendar-date semantics —
// see inputProps.ts), so a nullable date clears back to null and an
// invalid/partial entry writes the field's emptyValue. No raw-text state:
// unlike number inputs, the date control has no partial entries to
// preserve — the browser only fires change with "" or a complete date.
export const DateField = <F extends FieldFormApi>({
  form,
  path,
  label,
  min,
  max,
  ref,
}: DateFieldProps<F>) => {
  const field = useField<Date | null | undefined>(form, path);
  const a11y = useFieldA11y(field.error);
  return (
    <FieldShell
      id={a11y.id}
      errorId={a11y.errorId}
      label={label}
      error={field.error}
    >
      <input
        id={a11y.id}
        ref={ref}
        {...dateInputProps(field)}
        min={min}
        max={max}
        aria-describedby={a11y.describedBy}
      />
    </FieldShell>
  );
};

export type NumberFieldProps<F extends FieldFormApi = FieldFormApi> =
  Readonly<{
    form: F;
    path: PathsAccepting<F, number | null | undefined>;
    label?: ReactNode;
    placeholder?: string;
    // Shown for text that is not a number; see NumberInputOptions.
    invalidMessage?: string;
    ref?: FieldRef<HTMLInputElement>;
  }>;

export type NumberInputBinding = Readonly<{
  name: string;
  value: string;
  inputMode: "decimal";
  "aria-invalid": true | undefined;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
  onBlur: () => void;
}>;

export type NumberInputOptions = Readonly<{
  // Shown for text that is not a number. Defaults to what the field's schema
  // says about it (z.number({ error: "..." }), or zod's own message).
  invalidMessage?: string;
}>;

type NumberEditState = Readonly<{
  raw: string | null;
  // The form value this hook last wrote (or observed when it kept a partial
  // entry). When field.value diverges, an external writer (reset/adoptValues/
  // another field) changed it — drop the raw text so the input shows it.
  pushed: number | null | undefined;
}>;

const IDLE_EDIT: NumberEditState = { raw: null, pushed: undefined };

// Holds the raw text while editing so intermediate, not-yet-valid numbers
// ("-", "1.", "1e") stay visible instead of being coerced to "". Keystrokes
// that parse to a number (via the shared parseNumberText rules) are pushed to
// the form; input that does not parse is recorded on the form as unreadable
// (useUnreadableText), so it survives blur, shows an error and blocks submit
// instead of hiding the last good value. On blur a parsed entry snaps to the
// form's canonical value, and an external value change while editing wins
// over the text (render-phase derived-state reset).
// `invalidMessage` replaces the schema's own words for unreadable text.
// Exported for custom number inputs (and the CLI's kit adapters mirror its
// semantics): spread the binding onto an <input type="text"> — a naive
// value={String(field.value)} controlled input eats the "." of "85000.50"
// and the "-" of "-5" as they're typed.
export const useNumberInput = (
  field: UseFieldReturn<number | null | undefined>,
  options?: NumberInputOptions,
): NumberInputBinding => {
  const unreadable = useUnreadableText(field);
  const [edit, setEdit] = useState<NumberEditState>(IDLE_EDIT);
  const externallyChanged =
    edit.raw !== null && !Object.is(field.value, edit.pushed);
  if (externallyChanged) {
    setEdit(IDLE_EDIT);
  }
  const raw = externallyChanged ? null : edit.raw;
  return {
    name: field.path,
    value: unreadable.text ?? raw ?? numberToInputText(field.value),
    inputMode: "decimal",
    "aria-invalid": hasFieldError(field.error) ? true : undefined,
    onChange: (e) => {
      const text = e.target.value;
      const parsed = parseNumberText(text);
      switch (parsed.kind) {
        case "empty": {
          const empty = field.emptyValue;
          unreadable.release();
          setEdit({ raw: text, pushed: empty });
          field.setValue(empty);
          return;
        }
        case "number":
          unreadable.release();
          setEdit({ raw: text, pushed: parsed.value });
          field.setValue(parsed.value);
          return;
        case "invalid":
          // The form keeps the text where it can. Otherwise it stays local,
          // with the untouched form value remembered so it doesn't read as
          // an external change.
          setEdit(
            unreadable.hold(text, options?.invalidMessage)
              ? IDLE_EDIT
              : { raw: text, pushed: field.value },
          );
          return;
      }
    },
    onBlur: () => {
      setEdit(IDLE_EDIT);
      field.onBlur();
    },
  };
};

export const NumberField = <F extends FieldFormApi>({
  form,
  path,
  label,
  placeholder,
  invalidMessage,
  ref,
}: NumberFieldProps<F>) => {
  const field = useField<number | null | undefined>(form, path);
  const binding = useNumberInput(
    field,
    invalidMessage === undefined ? undefined : { invalidMessage },
  );
  const a11y = useFieldA11y(field.error);
  return (
    <FieldShell
      id={a11y.id}
      errorId={a11y.errorId}
      label={label}
      error={field.error}
    >
      <input
        id={a11y.id}
        ref={ref}
        type="text"
        {...binding}
        placeholder={placeholder}
        aria-describedby={a11y.describedBy}
      />
    </FieldShell>
  );
};

export type CheckboxFieldProps<F extends FieldFormApi = FieldFormApi> =
  Readonly<{
    form: F;
    path: PathsAccepting<F, boolean | null | undefined>;
    label?: ReactNode;
    ref?: FieldRef<HTMLInputElement>;
  }>;

export const CheckboxField = <F extends FieldFormApi>({
  form,
  path,
  label,
  ref,
}: CheckboxFieldProps<F>) => {
  const field = useField<boolean | null | undefined>(form, path);
  const a11y = useFieldA11y(field.error);
  return (
    <FieldShell
      id={a11y.id}
      errorId={a11y.errorId}
      label={label}
      error={field.error}
      wrapLabel
    >
      <input
        id={a11y.id}
        ref={ref}
        {...checkboxProps(field)}
        aria-describedby={a11y.describedBy}
      />
    </FieldShell>
  );
};

export type SelectFieldOption<T extends string> = Readonly<{
  value: T;
  label: ReactNode;
}>;

// P is the chosen path; the options' values are checked against the
// field's own string union at that path (SelectValueAt), so an option the
// schema's z.enum does not list is a compile error where it is written.
export type SelectFieldProps<
  F extends FieldFormApi = FieldFormApi,
  P extends PathsAccepting<F, string | null | undefined> = PathsAccepting<
    F,
    string | null | undefined
  >,
> = Readonly<{
  form: F;
  path: P;
  label?: ReactNode;
  options: readonly SelectFieldOption<SelectValueAt<F, P>>[];
  // Shown as a disabled first option while the field has no value, so the
  // select stays controlled and the blank state is visible instead of
  // silently displaying the first option. Ignored when `options` itself
  // contains a ""-valued entry — that explicit, labelled option IS the
  // blank state and renders instead.
  placeholder?: string;
  ref?: FieldRef<HTMLSelectElement>;
}>;

export const SelectField = <
  F extends FieldFormApi,
  P extends PathsAccepting<F, string | null | undefined>,
>({
  form,
  path,
  label,
  options,
  placeholder,
  ref,
}: SelectFieldProps<F, P>) => {
  // null included: a nullable enum's "not chosen yet" must render the empty
  // option, or the browser shows the first real option while state stays null.
  const field = useField<SelectValueAt<F, P> | null | undefined>(form, path);
  const a11y = useFieldA11y(field.error);
  const select = selectProps(field);
  // A clearable field (nullable, optional, or defaulted) must be clearable
  // BACK to its emptyValue through the UI, so its empty option stays
  // visible after a choice and stays selectable — selectProps writes the
  // emptyValue for it. Everywhere else the empty option is only a
  // placeholder: visible while nothing is chosen, never selectable.
  // The value condition derives from selectProps' own coercion (undefined,
  // null, and "" all render as value ""), so any blank the select displays
  // has a matching option by construction. When the options list supplies
  // its OWN ""-valued entry, that explicit option IS the blank state —
  // rendering the implicit one too would duplicate the value, and the
  // browser would select the first (unlabelled) match instead.
  const clearable = field.clearable;
  const hasExplicitEmptyOption = options.some((opt) => opt.value === "");
  const showEmptyOption =
    !hasExplicitEmptyOption &&
    (clearable || select.value === "" || placeholder !== undefined);
  return (
    <FieldShell
      id={a11y.id}
      errorId={a11y.errorId}
      label={label}
      error={field.error}
    >
      <select
        id={a11y.id}
        ref={ref}
        {...select}
        aria-describedby={a11y.describedBy}
      >
        {showEmptyOption ? (
          <option value="" disabled={!clearable}>
            {placeholder ?? ""}
          </option>
        ) : null}
        {options.map((opt, index) => (
          // Index-qualified: option lists may legitimately repeat a value
          // (e.g. differently-labelled aliases), and bare value keys would
          // collide.
          <option key={`${index}-${opt.value}`} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </FieldShell>
  );
};
