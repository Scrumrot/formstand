import { useCallback, useEffect, useMemo, useRef } from "react";
import type { z } from "zod";
import type { StoreApi } from "zustand/vanilla";
import { useStore } from "zustand/react";
import { useShallow } from "zustand/react/shallow";
import type { Form } from "../core/createForm";
import { type Debouncer, createDebouncer } from "../core/debounce";
import { isFieldDirty } from "../core/equality";
import type {
  DefaultPathDepth,
  FieldPath,
  FieldValue,
  PathDepth,
} from "../core/fieldPath";
import { entryAt, flagAt } from "../core/maps";
import { type ValidationTrigger, shouldValidateOn } from "../core/mode";
import { getAtPath } from "../core/path";
import type { FormState, UnreadableInput } from "../core/types";
import {
  type FieldValidationResult,
  type SettledFieldValidationResult,
  emptyValueForSchema,
  isClearableSchema,
  fieldSchemaForIntrospection,
  reportBackgroundFailure,
} from "../core/validation";

type ReadonlyStore<T> = Pick<
  StoreApi<T>,
  "getState" | "getInitialState" | "subscribe"
>;

// Method (shorthand) syntax on purpose: method parameters are checked
// bivariantly, so a Form<TSchema> — whose write methods take the narrower
// FieldPath<...> instead of string — still satisfies this API. Prefer calling
// these through a typed Form when you have one.
export type FieldFormApi = Readonly<{
  store: ReadonlyStore<FormState<unknown>>;
  setValue(path: string, value: unknown): void;
  setTouched(path: string, touched?: boolean): void;
  setError(path: string, errors: string | readonly string[]): void;
  clearErrors(path?: string): void;
  validateField(path: string): FieldValidationResult;
  // Settled by contract: an awaited pass can never resolve "pending" —
  // the promise IS the pending state, and a resolved {kind: "pending"}
  // would carry a promise that never runs. Custom implementations were
  // always expected to resolve settled; the type now says so.
  validateFieldAsync(path: string): Promise<SettledFieldValidationResult>;
  // Optional (see the structural contracts rule): without it, number and
  // masked inputs keep unreadable text to themselves and drop it on blur.
  setUnreadable?(path: string, input: UnreadableInput | null): () => void;
}>;

export type FieldPathArg<TValues> =
  | string
  | ((state: FormState<TValues>) => string);

export type UseFieldOptions = Readonly<{
  debounceMs?: number;
}>;

export type UseFieldReturn<TValue> = Readonly<{
  // The resolved field path — useful as an input's `name` attribute (the
  // bound prop builders spread it as `name`).
  path: string;
  value: TValue;
  // The slice of initialValues at this path (what `dirty` compares against).
  initialValue: TValue;
  // What a cleared input writes back: null when the field's schema is
  // nullable (introspected when the form carries its schema — the zod-first
  // source of truth), undefined when it is optional or unknown. Falls back
  // to "the initial value was null" for schema-less FieldFormApi forms.
  emptyValue: null | undefined;
  // Whether the schema ACCEPTS that emptyValue (optional / nullable /
  // defaulted — see isClearableSchema). The string-shaped bindings write
  // emptyValue on a cleared input only when this is true; a required
  // string cleared to "" stays "" so the schema judges a visible value
  // instead of a hole it rejects. Schema-less forms fall back to the same
  // heuristic as emptyValue: a null initial value reads as clearable.
  clearable: boolean;
  error: readonly string[] | undefined;
  // The first error message, or undefined when the channel is empty — the
  // display shorthand every adapter otherwise re-derives by hand (the
  // `error?.[0]`-with-empty-array-guard helper each generated kit adapter
  // used to open with).
  firstError: string | undefined;
  touched: boolean;
  dirty: boolean;
  isValidating: boolean;
  // Text a bound input shows here that did not read as a value, while it
  // stands. The field is invalid until it is corrected or released.
  unreadable?: UnreadableInput | undefined;
  // For inputs that parse text themselves (useNumberInput and useMaskedInput
  // call it for you): record such text, or null once it reads. Returns a
  // release for this one entry. Absent on a form without support for it.
  setUnreadable?:
    | ((input: UnreadableInput | null) => () => void)
    | undefined;
  setValue: (value: TValue) => void;
  setTouched: (touched?: boolean) => void;
  // A single string is shorthand for a one-element array (like form.setError).
  setError: (errors: string | readonly string[]) => void;
  clearError: () => void;
  validate: () => FieldValidationResult;
  // Settled: awaited passes never resolve "pending" (see FieldFormApi).
  validateAsync: () => Promise<SettledFieldValidationResult>;
  onBlur: () => void;
}>;

type FieldSlice<TValue> = Readonly<{
  path: string;
  value: TValue;
  initialValue: TValue;
  error: readonly string[] | undefined;
  touched: boolean;
  dirty: boolean;
  isValidating: boolean;
  unreadable: UnreadableInput | undefined;
  // The field's schema for introspection, resolved against the live values
  // (see fieldSchemaForIntrospection), or null without a schema.
  schema: z.ZodType | null;
}>;

// The readable-error trap-guard for `useField<Values>(typedForm, "email")`:
// any explicit type argument arity-matches ONLY the one-type-parameter
// overloads, and the structural one's `schema?: undefined` brand then
// rejects the Form with a baffling "... not assignable to type 'undefined'".
// The error overload below intercepts that shape: its TValue defaults to
// this unexported sentinel — an INFERRED call can never produce it (TValue
// has no inference site, so it always falls back to the default), which
// collapses `path` to `never` and fails the overload silently — while an
// EXPLICIT TValue (never assignable to the unexported brand) on a
// schema-carrying form types `path` as a string-literal error message, so
// the compiler blames the path argument with instructions instead of brand
// internals.
declare const inferredCallsOnly: unique symbol;
interface InferredTypeArg {
  readonly [inferredCallsOnly]: typeof inferredCallsOnly;
}

// Overload order is deliberate. When no overload matches, TypeScript reports
// the LAST candidate's error — so the typed-path overload sits last, and a
// typo'd path on a Form<TSchema> is blamed on the path argument against the
// full FieldPath union ('"naem"' is not assignable to '"name" | "age" | ...')
// instead of on the form argument.
// The form is matched structurally (schema witness + typed store) instead
// of as Form<TSchema, D>: every Form is assignable regardless of its
// pathDepth, and keeping this overload at ONE type parameter preserves
// explicit instantiation expressions (`typeof useField<Schema, "name">`) —
// TS applies explicit type args to every arity-compatible overload, so a
// second parameter here would check "name" against it.
export function useField<TSchema extends z.ZodType>(
  form: FieldFormApi &
    Readonly<{
      schema: TSchema;
      store: ReadonlyStore<FormState<z.input<TSchema>>>;
    }>,
  pathSelector: (state: FormState<z.input<TSchema>>) => string,
  options?: UseFieldOptions,
): UseFieldReturn<unknown>;
// The trap-guard (see InferredTypeArg above): an explicit type argument on a
// schema-carrying form binds here and blames the path argument with a
// readable instruction. Inferred calls can never select it — TValue stays
// at its sentinel default and `path` collapses to `never`.
export function useField<TValue = InferredTypeArg>(
  form: FieldFormApi & Readonly<{ schema: z.ZodType }>,
  path: TValue extends InferredTypeArg
    ? never
    : "Remove the explicit type argument: a schema-typed form infers the value type from the path",
  options?: UseFieldOptions,
): UseFieldReturn<TValue>;
// The `schema?: undefined` brand forces TS past this widened overload when a
// real Form is passed (Form has `schema: TSchema`, not undefined). Without
// it, a Form<TSchema> with an invalid path would silently bind here and
// return UseFieldReturn<unknown>.
export function useField<TValue = unknown>(
  form: FieldFormApi & { readonly schema?: undefined },
  path: FieldPathArg<unknown>,
  options?: UseFieldOptions,
): UseFieldReturn<TValue>;
// D is recovered from the form argument (the Form type's "~pathDepth"
// marker), so a `pathDepth: 12` form checks paths against its widened union.
// It sits LAST (P's constraint forward-references it — legal in TS) with a
// default, so pre-existing explicit instantiations like
// `useField<typeof schema, "name">` keep their arity.
export function useField<
  TSchema extends z.ZodType,
  P extends FieldPath<z.input<TSchema>, D>,
  D extends PathDepth = DefaultPathDepth,
>(
  form: Form<TSchema, D>,
  path: P,
  options?: UseFieldOptions,
): UseFieldReturn<FieldValue<z.input<TSchema>, P>>;
export function useField<TValue = unknown>(
  form: FieldFormApi,
  pathArg: FieldPathArg<unknown>,
  options?: UseFieldOptions,
): UseFieldReturn<TValue> {
  // Schema introspection wins over the runtime heuristic when the form
  // carries its schema (Form<TSchema> does; a bare FieldFormApi may not).
  const formSchema = (form as Readonly<{ schema?: z.ZodType }>).schema;
  const slice = useStore(
    form.store,
    useShallow((state): FieldSlice<TValue> => {
      const p =
        typeof pathArg === "function" ? pathArg(state) : pathArg;
      const value = getAtPath(state.values, p);
      const initialValue = getAtPath(state.initialValues, p);
      return {
        path: p,
        value: value as TValue,
        initialValue: initialValue as TValue,
        // Own-key reads: a field named "constructor" or "toString" would
        // otherwise read Object.prototype's function as its error/flag.
        error: entryAt(state.errors, p),
        touched: flagAt(state.touched, p),
        dirty: isFieldDirty(value, initialValue),
        isValidating: flagAt(state.isValidating, p),
        unreadable:
          state.unreadable === undefined
            ? undefined
            : entryAt(state.unreadable, p),
        // Resolved inside the selector so a discriminant change re-reads
        // the ACTIVE variant's wrapper for a key the variants share; the
        // schema node is a stable reference, so the shallow compare holds.
        schema:
          formSchema === undefined
            ? null
            : fieldSchemaForIntrospection(formSchema, p, state.values),
      };
    }),
  );
  const path = slice.path;

  const sub = slice.schema;
  const initialValue = slice.initialValue;
  const { emptyValue, clearable } = useMemo(() => {
    if (sub !== null) {
      return {
        emptyValue: emptyValueForSchema(sub),
        clearable: isClearableSchema(sub),
      };
    }
    // Schema-less heuristic: a null initial value is the one runtime signal
    // that null round-trips, so it drives both answers.
    return initialValue === null
      ? { emptyValue: null, clearable: true }
      : { emptyValue: undefined, clearable: false };
  }, [sub, initialValue]);

  const debounceMs = options?.debounceMs;
  // One debouncer per (form, path, debounceMs) identity, created lazily on
  // the first debounced trigger and cancelled by the effect cleanup on
  // unmount or identity change — the ref keeps it across renders.
  const debouncerRef = useRef<Debouncer | null>(null);
  // The store subscription that watches for a rebase while a debounced
  // validation is waiting (see triggerValidate). At most one at a time.
  const rebaseWatchRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      debouncerRef.current?.cancel();
      debouncerRef.current = null;
      rebaseWatchRef.current?.();
      rebaseWatchRef.current = null;
    };
  }, [form, path, debounceMs]);

  // The core routes async schemas itself: validateField returns
  // { kind: "pending" } having already started the async pass, which
  // commits its errors and isValidating flags to the store — so the
  // result needs no handling here beyond observing a rejection.
  const validateNow = useCallback(() => {
    const result = form.validateField(path);
    if (result.kind === "pending") {
      void result.promise.catch(reportBackgroundFailure);
    }
  }, [form, path]);

  const triggerValidate = useCallback(() => {
    if (debounceMs !== undefined && debounceMs > 0) {
      const debouncer = debouncerRef.current ?? createDebouncer(debounceMs);
      debouncerRef.current = debouncer;
      // The pending timer is invisible to the store, so a reset() /
      // adoptValues() inside the debounce window cannot cancel it the way
      // it invalidates in-flight validation (the ownership tokens): the
      // fire would claim a FRESH token and re-commit errors onto the
      // rebased form. Two fire-time guards close it. A REBASE is detected
      // as "the values reference moved since scheduling AND now IS
      // initialValues", which is exactly what reset and adoptValues leave
      // behind and nothing else produces (a keystroke moves the reference
      // away from initialValues, not onto it). The bare "values is
      // initialValues" test used before also matched a form nobody has
      // typed in yet, so a blur with debounceMs on an untouched required
      // field never validated. The second guard drops a stale fire: a path
      // whose value changed since scheduling (the write that changed it
      // scheduled its own validation, or was a restore to other values).
      // Scheduling runs after setValue, so the captured value is the
      // keystroke being validated.
      //
      // Those two look at the state the timer finds, and a rebase can be
      // gone from it by then: adoptValues(form.getState().values), the
      // save-then-rebase recipe, keeps the values reference, and an edit to
      // another field after a reset moves values off initialValues again.
      // Both left the timer to commit an error onto the rebased form. So
      // the wait itself watches the store, and a rebase seen as it happens
      // (initialValues replaced, or values moved ONTO initialValues) cancels
      // the timer.
      const scheduledValues = form.store.getState().values;
      const scheduled = getAtPath(scheduledValues, path);
      rebaseWatchRef.current?.();
      const stopWatching = form.store.subscribe((next, prev) => {
        const rebased =
          next.initialValues !== prev.initialValues ||
          (next.values !== prev.values && next.values === next.initialValues);
        if (!rebased) return;
        debouncer.cancel();
        stopWatching();
        if (rebaseWatchRef.current === stopWatching) {
          rebaseWatchRef.current = null;
        }
      });
      rebaseWatchRef.current = stopWatching;
      debouncer.schedule(() => {
        stopWatching();
        if (rebaseWatchRef.current === stopWatching) {
          rebaseWatchRef.current = null;
        }
        const state = form.store.getState();
        const rebased =
          state.values !== scheduledValues &&
          state.values === state.initialValues;
        if (rebased) return;
        if (!Object.is(getAtPath(state.values, path), scheduled)) return;
        // Nobody awaits a trigger's pass: a rejecting refine is reported
        // (the core has released the field's flag) instead of escaping as
        // an unhandled rejection.
        void form.validateFieldAsync(path).catch(reportBackgroundFailure);
      });
      return;
    }
    validateNow();
  }, [form, path, debounceMs, validateNow]);

  const setValue = useCallback(
    (value: TValue) => {
      const before = form.store.getState();
      form.setValue(path, value);
      const state = form.store.getState();
      // A no-op write (the identical value — createForm's setValue identity
      // guard leaves the state reference untouched) skips the revalidation
      // gate too: nothing changed, so the current error state already
      // reflects this value. Custom FieldFormApi implementations without
      // the guard produce a fresh state and keep the old behavior.
      if (state === before) return;
      if (
        shouldValidateOn(
          "change",
          state.mode,
          state.reValidateMode,
          state.submitCount > 0,
          flagAt(state.touched, path),
        )
      ) {
        triggerValidate();
      }
    },
    [form, path, triggerValidate],
  );

  const setTouched = useCallback(
    (touched?: boolean) => form.setTouched(path, touched),
    [form, path],
  );

  const setError = useCallback(
    // Normalize the string shorthand HERE, before forwarding: custom
    // FieldFormApi implementations written against the pre-0.4 surface are
    // typed for readonly string[] and must never receive a bare string.
    (errors: string | readonly string[]) =>
      form.setError(path, typeof errors === "string" ? [errors] : errors),
    [form, path],
  );

  const clearError = useCallback(
    () => form.clearErrors(path),
    [form, path],
  );

  const validate = useCallback(() => form.validateField(path), [form, path]);

  const validateAsync = useCallback(
    () => form.validateFieldAsync(path),
    [form, path],
  );

  const setUnreadable = useMemo(
    () =>
      form.setUnreadable === undefined
        ? undefined
        : (input: UnreadableInput | null) =>
            form.setUnreadable?.(path, input) ?? (() => undefined),
    [form, path],
  );

  const onBlur = useCallback(() => {
    form.setTouched(path, true);
    const state = form.store.getState();
    const due = (trigger: ValidationTrigger): boolean =>
      shouldValidateOn(
        trigger,
        state.mode,
        state.reValidateMode,
        state.submitCount > 0,
        true,
      );
    // Unreadable text writes no value, so a form that validates on change
    // has not judged it yet; judging it per keystroke would flag the "-" of
    // a "-5" being typed. Leaving the field is when that change is due.
    const unreadable =
      state.unreadable !== undefined &&
      entryAt(state.unreadable, path) !== undefined;
    if (due("blur") || (unreadable && due("change"))) {
      // Leaving the field is the moment to judge it: a change debounce
      // still pending is dropped in favour of validating now, so
      // debounceMs throttles keystroke validation without delaying the
      // verdict on blur (the one the user is waiting for).
      debouncerRef.current?.cancel();
      validateNow();
    }
  }, [form, path, validateNow]);

  return useMemo(
    () => ({
      path: slice.path,
      value: slice.value,
      initialValue: slice.initialValue,
      emptyValue,
      clearable,
      error: slice.error,
      // `?.[0]` covers both the undefined channel and an empty array.
      firstError: slice.error?.[0],
      touched: slice.touched,
      dirty: slice.dirty,
      isValidating: slice.isValidating,
      unreadable: slice.unreadable,
      setUnreadable,
      setValue,
      setTouched,
      setError,
      clearError,
      validate,
      validateAsync,
      onBlur,
    }),
    [slice, emptyValue, clearable, setUnreadable, setValue, setTouched, setError, clearError, validate, validateAsync, onBlur],
  );
}
