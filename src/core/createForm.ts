import type { z } from "zod";
import type { StoreApi } from "zustand/vanilla";
import { createStore } from "zustand/vanilla";
import { devtools } from "zustand/middleware";
import {
  type IndexMapper,
  insertAt,
  invertMapper,
  moveFromTo,
  reKeyByArrayPath,
  removeAt,
  swapIndices,
} from "./array";
import { clearArrayOpsUnder, recordArrayOp } from "./arrayOpLog";
import { isFieldDirty, isPlainObject, valuesEqual } from "./equality";
import { isDevBuild, isDevToolsBuild } from "./env";
import { entryAt, flagAt } from "./maps";
import type {
  ArrayFieldPath,
  ArrayItemOf,
  DefaultPathDepth,
  FieldPath,
  FieldValue,
  IsUnion,
  PathDepth,
} from "./fieldPath";
import type { ValidationMode } from "./mode";
import { getAtPath, hasOwnSlot, setAtPath, slotAtPath } from "./path";
import type {
  BoolMap,
  ErrorMap,
  FormState,
  UnreadableInput,
} from "./types";
import {
  type FieldValidationResult,
  type FieldsValidationResult,
  type SettledFieldValidationResult,
  type SettledFieldsValidationResult,
  type SettledValidationResult,
  type ValidationResult,
  containerKindAt,
  fieldSchemaAtPath,
  isAsyncRequiredError,
  isPathOrChild,
  prefixErrorKeys,
  reportBackgroundFailure,
  schemaHasPath,
  validateAsync,
  validateSync,
  wordsForUnreadable,
} from "./validation";

export type ReadonlyStoreApi<T> = Pick<
  StoreApi<T>,
  "getState" | "getInitialState" | "subscribe"
>;

export type CreateFormOptions<
  TSchema extends z.ZodType,
  D extends PathDepth = DefaultPathDepth,
> = Readonly<{
  initialValues: z.input<TSchema>;
  // TYPE-LEVEL ONLY: the typed-path depth budget for this form, in SEGMENTS
  // (default 9). The runtime ignores it entirely — every path API already
  // walks any depth — it only widens (or narrows) the FieldPath union the
  // form's typed surface is checked against. Raising it is a deliberate
  // TypeScript compile-time trade: the union's size grows with every level
  // the type recurses into, and every path-taking call pays for it in the
  // editor. Reach for it when one deep store backs many forms (a global
  // store whose leaves sit past 9 segments); must be a number LITERAL
  // (e.g. `pathDepth: 12`) so the budget stays a compile-time constant.
  // The `PathDepth` constraint (0-25, the Prev table's range) makes an
  // out-of-range literal or a widened `number` variable a compile error at
  // the call site. The intersection additionally rejects a UNION depth
  // (`cond ? 12 : 9` infers D = 9 | 12, a budget assignable to neither
  // Form<S, 9> nor Form<S, 12>): for a single literal the extra operand is
  // `unknown` and the type stays `D`, keeping literal inference intact; for
  // a union it becomes `never`, so the value can't satisfy the property and
  // the call errors instead of minting an unusable Form type.
  pathDepth?: D & (IsUnion<D> extends true ? never : unknown);
  mode?: ValidationMode;
  reValidateMode?: ValidationMode;
  // Run a full validation pass at creation so the error map (and flags derived
  // from it, like `useIsValid`) reflect the initial values immediately rather
  // than reading as error-free until the first blur/change/submit. Async
  // schemas validate in the background. Note this surfaces errors for untouched
  // fields right away — gate error display on `touched` if that's not wanted.
  validateOnMount?: boolean;
  // Connect the form's store to the Redux DevTools extension (zustand's
  // devtools middleware), named so multiple forms are distinguishable:
  // `devtools: "checkout"` shows a "checkout" instance with every state
  // write inspectable and time-travelable. `true` uses "formstand". Off by
  // default; when the extension isn't installed the middleware is inert.
  devtools?: boolean | string;
}>;

export type SubmitHandler<TSchema extends z.ZodType> = (
  data: z.output<TSchema>,
) => void | Promise<void>;

export type InvalidSubmitHandler = (errors: ErrorMap) => void;

export type SubmitOptions = Readonly<{
  force?: boolean;
  // The options-object spelling of submit's second argument, the shape
  // useFormAction's FormActionOptions always had, so the two surfaces
  // read the same. In the positional shape a positional onInvalid wins.
  onInvalid?: InvalidSubmitHandler;
  // Called when onValid throws or rejects (the "error" SubmitResult) — the
  // save-failure hook, mirroring onInvalid for the validation side. The
  // result still resolves {kind: "error"}, so imperative submit() callers
  // can keep switching on it instead.
  onError?: (error: unknown) => void;
}>;

// "valid": validation passed and onValid ran to completion. "invalid":
// validation failed (onInvalid ran; errors written and their fields marked
// touched, unless the values changed while validation was in flight — see
// submit). "skipped": another submit was already in flight and force wasn't
// set. "error": onValid threw or rejected — submit resolves with the thrown
// value instead of rejecting, so handleSubmit used as an event handler never
// produces an unhandled rejection. No error state is written for this kind;
// surface the failure yourself (e.g. via setError).
export type SubmitResult<TOutput> =
  | Readonly<{ kind: "valid"; data: TOutput }>
  | Readonly<{ kind: "invalid"; errors: ErrorMap }>
  | Readonly<{ kind: "skipped" }>
  | Readonly<{ kind: "error"; error: unknown }>;

// Root-level errors (schema-wide .refine) live at the "" key. Exported for
// wrappers that forward setError / clearErrors / validateField calls and
// had to re-derive `FieldPath | ""` by hand.
export type ErrorPath<TValues, D extends PathDepth = DefaultPathDepth> =
  | FieldPath<TValues, D>
  | "";

// No keepDirty: per-field dirtiness is derived from values vs initialValues,
// and reset makes those equal by definition — a kept dirty map would say
// "dirty" while every field-level read says "clean".
export type ResetOptions = Readonly<{
  keepErrors?: boolean;
  keepTouched?: boolean;
  keepSubmitCount?: boolean;
}>;

// The same slice useField renders, so an imperative reader (getFieldState,
// a watchField listener) and a bound component agree field for field.
export type FieldSnapshot<TValue> = Readonly<{
  value: TValue;
  // The slice of initialValues at the path (what `dirty` compares against).
  initialValue: TValue;
  error: readonly string[] | undefined;
  // The first message, or undefined: the display shorthand useField has.
  firstError: string | undefined;
  touched: boolean;
  dirty: boolean;
  isValidating: boolean;
}>;

// firstError derives from `error`, so the identity compare on `error`
// covers it.
const shallowFieldEqual = <TValue>(
  a: FieldSnapshot<TValue>,
  b: FieldSnapshot<TValue>,
): boolean =>
  Object.is(a.value, b.value) &&
  Object.is(a.initialValue, b.initialValue) &&
  a.error === b.error &&
  a.touched === b.touched &&
  a.dirty === b.dirty &&
  a.isValidating === b.isValidating;

export type Form<
  TSchema extends z.ZodType,
  D extends PathDepth = DefaultPathDepth,
> = Readonly<{
  // Type-level marker only — never present at runtime. It carries the form's
  // typed-path depth budget (createForm's `pathDepth`, default 9) in a
  // directly-inferable position so the React hooks' `Form<TSchema, D>`
  // parameters recover D from the form argument (inferring it out of the
  // FieldPath instantiations in the method types below is not something TS
  // can do). It also makes the budget part of the form's identity:
  // Form<S, 12> is deliberately not assignable to Form<S, 9>.
  "~pathDepth"?: D;
  schema: TSchema;
  store: ReadonlyStoreApi<FormState<z.input<TSchema>>>;
  getState: () => FormState<z.input<TSchema>>;
  subscribe: (
    listener: (
      state: FormState<z.input<TSchema>>,
      prev: FormState<z.input<TSchema>>,
    ) => void,
  ) => () => void;
  getField: <P extends FieldPath<z.input<TSchema>, D>>(
    path: P,
  ) => FieldValue<z.input<TSchema>, P>;
  // The listener gets the previous snapshot too, the way watchValue
  // passes the previous value, so "did the error just appear" and "did
  // the field just become dirty" need no ref in the caller.
  watchField: <P extends FieldPath<z.input<TSchema>, D>>(
    path: P,
    listener: (
      snapshot: FieldSnapshot<FieldValue<z.input<TSchema>, P>>,
      previous: FieldSnapshot<FieldValue<z.input<TSchema>, P>>,
    ) => void,
  ) => () => void;
  watchValue: <P extends FieldPath<z.input<TSchema>, D>>(
    path: P,
    listener: (
      value: FieldValue<z.input<TSchema>, P>,
      previous: FieldValue<z.input<TSchema>, P>,
    ) => void,
  ) => () => void;
  // Watches THE WHOLE values object — the name is watchValue + "s" as in
  // "all the values", not "watchValue over many paths". Fires whenever any
  // value changes (reference-compared). A multi-path watcher, if one ever
  // ships, would be a new API rather than a change to this one.
  watchValues: (
    listener: (
      values: z.input<TSchema>,
      previous: z.input<TSchema>,
    ) => void,
  ) => () => void;
  setValue: <P extends FieldPath<z.input<TSchema>, D>>(
    path: P,
    value: FieldValue<z.input<TSchema>, P>,
  ) => void;
  setValues: (next: z.input<TSchema>) => void;
  setTouched: (path: FieldPath<z.input<TSchema>, D>, touched?: boolean) => void;
  setSubmitting: (value: boolean) => void;
  setMode: (mode: ValidationMode) => void;
  setReValidateMode: (mode: ValidationMode) => void;
  setError: (
    path: ErrorPath<z.input<TSchema>, D>,
    errors: string | readonly string[],
  ) => void;
  // Replaces the whole server channel. An empty list is the absence of an
  // error, never an entry, the same rule setError and addErrors apply.
  setErrors: (errors: ErrorMap) => void;
  // The merge-many sibling of setError: server responses arrive as a MAP
  // of runtime-keyed field errors, and mapping them one setError at a time
  // forced a typed-path cast per call (the docs' own examples did), while
  // setErrors REPLACES the whole channel and cannot be used incrementally.
  // The server channel is inherently runtime-keyed, so this takes the map
  // as-is; an empty array removes its key, like setError.
  addErrors: (errors: ErrorMap) => void;
  clearErrors: (path?: ErrorPath<z.input<TSchema>, D>) => void;
  // The patch type omits `errors`: the merged map is derived from
  // schemaErrors/serverErrors, so writing it directly is unrepresentable for
  // TS callers (plain-JS writes are ignored with a warning).
  // Record text an input shows but could not read as a value (null clears
  // it). While it stands, validation reports the path as invalid, so submit
  // is refused instead of sending the last readable value from behind it.
  // The returned function releases this entry wherever an array op has moved
  // it since, which a path cannot do; an unmounting input calls it.
  setUnreadable: (
    path: FieldPath<z.input<TSchema>, D>,
    input: UnreadableInput | null,
  ) => () => void;
  updateState: (
    updater: (
      state: FormState<z.input<TSchema>>,
    ) => Partial<Omit<FormState<z.input<TSchema>>, "errors">>,
  ) => void;
  reset: (
    nextInitial?: Partial<z.input<TSchema>>,
    options?: ResetOptions,
  ) => void;
  // Reset one field to its initial value, clearing its (and its descendants')
  // dirty/touched/error state.
  resetField: (path: FieldPath<z.input<TSchema>, D>) => void;
  adoptValues: (values: z.input<TSchema>) => void;
  // One-shot read of a field's full slice (value/error/touched/dirty/
  // isValidating) — the imperative sibling of useField's state.
  getFieldState: <P extends FieldPath<z.input<TSchema>, D>>(
    path: P,
  ) => FieldSnapshot<FieldValue<z.input<TSchema>, P>>;
  validate: () => ValidationResult<z.output<TSchema>>;
  validateField: (path: ErrorPath<z.input<TSchema>, D>) => FieldValidationResult;
  // Mirrors validateField's discriminated result — "pending" (carrying the
  // already-started async pass's promise) when the schema needs async
  // parsing. A bare boolean | Promise<boolean> union would let a truthy
  // in-flight Promise silently pass `if (form.validateFields(...))` gates.
  validateFields: (
    paths: readonly FieldPath<z.input<TSchema>, D>[],
  ) => FieldsValidationResult;
  // Settled result types, deliberately: an AWAITED async pass can never
  // resolve "pending" (the promise IS the pending state), and the wider
  // union forced every exhaustive switch to carry a dead case — against
  // this codebase's own no-default-arm ethos. validateFieldsAsync below
  // was always typed this way; these two now match.
  validateAsync: () => Promise<SettledValidationResult<z.output<TSchema>>>;
  validateFieldAsync: (
    path: ErrorPath<z.input<TSchema>, D>,
  ) => Promise<SettledFieldValidationResult>;
  validateFieldsAsync: (
    paths: readonly FieldPath<z.input<TSchema>, D>[],
  ) => Promise<SettledFieldsValidationResult>;
  // Two call shapes, one body: the positional (onValid, onInvalid?,
  // options?) and the options object (onValid, { onInvalid, onError,
  // force }), which is the shape useFormAction's FormActionOptions always
  // had. Before the second shape, options without an invalid handler
  // meant `submit(onValid, undefined, { force: true })`.
  submit: {
    (
      onValid: SubmitHandler<TSchema>,
      onInvalid?: InvalidSubmitHandler,
      options?: SubmitOptions,
    ): Promise<SubmitResult<z.output<TSchema>>>;
    (
      onValid: SubmitHandler<TSchema>,
      options: SubmitOptions,
    ): Promise<SubmitResult<z.output<TSchema>>>;
  };
  // Every array op takes an ARRAY path (ArrayFieldPath: variable-length
  // arrays, optional/nullable included, tuples and scalars excluded), so a
  // misaddressed op is blamed on the path argument. The index-only ops
  // used to take any FieldPath and compile against a z.string(), then warn
  // and skip at runtime.
  arrayPush: <P extends ArrayFieldPath<z.input<TSchema>, D>>(
    path: P,
    item: ArrayItemOf<FieldValue<z.input<TSchema>, P>>,
  ) => void;
  arrayRemove: (
    path: ArrayFieldPath<z.input<TSchema>, D>,
    index: number,
  ) => void;
  arrayInsert: <P extends ArrayFieldPath<z.input<TSchema>, D>>(
    path: P,
    index: number,
    item: ArrayItemOf<FieldValue<z.input<TSchema>, P>>,
  ) => void;
  arrayMove: (
    path: ArrayFieldPath<z.input<TSchema>, D>,
    from: number,
    to: number,
  ) => void;
  arraySwap: (
    path: ArrayFieldPath<z.input<TSchema>, D>,
    a: number,
    b: number,
  ) => void;
  // Same two shapes as submit.
  handleSubmit: {
    (
      onValid: SubmitHandler<TSchema>,
      onInvalid?: InvalidSubmitHandler,
      options?: SubmitOptions,
    ): (event?: {
      preventDefault: () => void;
    }) => Promise<SubmitResult<z.output<TSchema>>>;
    (
      onValid: SubmitHandler<TSchema>,
      options: SubmitOptions,
    ): (event?: {
      preventDefault: () => void;
    }) => Promise<SubmitResult<z.output<TSchema>>>;
  };
  diff: () => Readonly<Record<string, unknown>>;
  dirtyFields: () => readonly string[];
  snapshot: () => FormState<z.input<TSchema>>;
  restore: (snapshot: FormState<z.input<TSchema>>) => void;
}>;

const emptyErrors = {} as ErrorMap;
const emptyBools = {} as BoolMap;

const identityMapper: IndexMapper = (n) => n;

const omitKey = <V>(
  map: Readonly<Record<string, V>>,
  key: string,
): Readonly<Record<string, V>> =>
  Object.fromEntries(Object.entries(map).filter(([k]) => k !== key));

// The many-keys sibling, one pass over the map. Folding omitKey per key
// (reduce with omitKey) rebuilt the whole map once per key, quadratic in
// the number of paths a plural pass carries.
const omitKeys = <V>(
  map: Readonly<Record<string, V>>,
  keys: ReadonlySet<string>,
): Readonly<Record<string, V>> => {
  if (keys.size === 0) return map;
  const entries = Object.entries(map);
  const kept = entries.filter(([k]) => !keys.has(k));
  return kept.length === entries.length ? map : Object.fromEntries(kept);
};

const inScopeOfAny = (key: string, paths: readonly string[]): boolean =>
  paths.some((p) => isPathOrChild(key, p));

// Drop every entry keyed at or under any of `paths` ("items" covers
// "items.0.name") — the shared scope filter for the path-keyed maps. Returns
// the input map unchanged when nothing is in scope, so identity-based
// subscribers don't re-fire.
const omitScope = <V>(
  map: Readonly<Record<string, V>>,
  paths: readonly string[],
): Readonly<Record<string, V>> => {
  const entries = Object.entries(map);
  const kept = entries.filter(([k]) => !inScopeOfAny(k, paths));
  return kept.length === entries.length ? map : Object.fromEntries(kept);
};

const pickScope = <V>(
  map: Readonly<Record<string, V>>,
  paths: readonly string[],
): Readonly<Record<string, V>> =>
  Object.fromEntries(
    Object.entries(map).filter(([k]) => inScopeOfAny(k, paths)),
  );

// Replace the slice of `prev` at or under `paths` with `scoped` (whose keys
// must already be within scope).
const mergeScopedErrors = (
  prev: ErrorMap,
  scoped: ErrorMap,
  paths: readonly string[],
): ErrorMap => ({ ...omitScope(prev, paths), ...scoped });

// Drop entries at `path` itself or an ancestor of it ("a" over "a.b"). The
// root "" entry is an ancestor of every path, so any value write releases it
// — a value write below a container stales the container-level server
// verdict too, per the documented release contract.
const releaseAncestorEntries = <V>(
  map: Readonly<Record<string, V>>,
  path: string,
): Readonly<Record<string, V>> => {
  const entries = Object.entries(map);
  const kept = entries.filter(([k]) => k !== "" && !isPathOrChild(path, k));
  return kept.length === entries.length ? map : Object.fromEntries(kept);
};

// Minimal divergent paths between values and initialValues: recurse through
// plain objects, report anything else (scalars, arrays, type mismatches) at
// its own path — arrays report their base path, and a divergent non-record
// root reports "". This is the derived source for diff()/dirtyFields(); the
// boolean per-field question is isFieldDirty.
const dirtyPathsOf = (
  values: unknown,
  initial: unknown,
  prefix: string,
): readonly string[] => {
  if (Object.is(values, initial)) return [];
  if (isPlainObject(values) && isPlainObject(initial)) {
    // One structural recursion: the deep compare runs only at leaf/array
    // boundaries below, never per ancestor level — otherwise every node is
    // re-deep-compared once per level above it (O(n × depth) for diff()).
    const keys = new Set([...Object.keys(values), ...Object.keys(initial)]);
    // Own keys only: the side that lacks "__proto__" read Object.prototype
    // for it, a plain object with no keys, so a `{}` written under that key
    // compared equal and the change was reported at the root instead.
    const own = (holder: Record<string, unknown>, k: string): unknown =>
      Object.hasOwn(holder, k) ? holder[k] : undefined;
    const childPaths = [...keys].flatMap((k) =>
      dirtyPathsOf(
        own(values, k),
        own(initial, k),
        prefix === "" ? k : `${prefix}.${k}`,
      ),
    );
    if (childPaths.length > 0) return childPaths;
    // Every shared key compared equal, so the key SETS decide: a mismatch
    // where the extra key holds undefined ({} vs { nickname: undefined })
    // reports the object itself, keeping diff()/dirtyFields() non-empty
    // whenever isFieldDirty/useIsDirty say dirty (valuesEqual's own rule).
    const sameKeySet =
      Object.keys(values).length === Object.keys(initial).length &&
      Object.keys(values).every((k) => Object.hasOwn(initial, k));
    return sameKeySet ? [] : [prefix];
  }
  return valuesEqual(values, initial) ? [] : [prefix];
};

// Key for the whole-form async validation's ownership token (internal —
// form-level in-flight state lives in FormState.isValidatingForm).
const FORM_SEQ_KEY = "__form__";

// Key for submit's ownership token: reset()/adoptValues() clear the token
// map, so an in-flight submit notices the form was rebased under it even
// when the values reference is unchanged (a bare reset() on a pristine form
// restores the same initialValues reference).
const SUBMIT_SEQ_KEY = "__submit__";

const stringArraysEqual = (
  a: readonly string[],
  b: readonly string[],
): boolean => a === b || (a.length === b.length && a.every((v, i) => v === b[i]));

// Preserve the previous array reference for entries whose messages didn't
// change (and the previous map itself when nothing changed at all), so field
// subscriptions comparing errors by identity don't re-fire on every pass.
// Own-key reads (entryAt) throughout: a bare `prev[k]` for k =
// "constructor" on an EMPTY map returned `Object`, which passed the
// undefined check and crashed stringArraysEqual on `.every` inside
// setState. Reachable from setError("constructor", ...), addErrors, and a
// schema that simply declares a field by that name.
const reuseErrorRefs = (next: ErrorMap, prev: ErrorMap): ErrorMap => {
  if (next === prev) return prev;
  const entries = Object.entries(next).map(([k, v]) => {
    const old = entryAt(prev, k);
    return [
      k,
      old !== undefined && stringArraysEqual(old, v) ? old : v,
    ] as const;
  });
  const sameShape =
    entries.length === Object.keys(prev).length &&
    entries.every(([k, v]) => entryAt(prev, k) === v);
  return sameShape ? prev : Object.fromEntries(entries);
};

// What one scope's parse yields: the error map scoped to `path` (sub-schema
// results re-key to absolute form paths; full-form results filter to the
// path's scope, except the root "" whose scope is explicitly the whole
// form), plus the WHOLE map when the parse was full-form. A full parse
// judged every key against the live values, so it is also the truth about
// keys outside the scope; a subschema parse judged only its slot and
// carries null. See pruneUnreported for what the commit does with it.
type ScopeParse = Readonly<{ scoped: ErrorMap; full: ErrorMap | null }>;

const noScopeErrors: ScopeParse = { scoped: emptyErrors, full: null };

// How many times one async pass re-judges a form that keeps changing under
// it (see parseFullOnLive). The runs are serial, so someone typing costs one
// check at a time and never a check per keystroke; the bound exists for
// values that never stop moving (a clock written into the form), where the
// caller awaiting the pass would otherwise wait forever.
const MAX_LIVE_RERUNS = 10;

const scopeParse = (
  result: SettledValidationResult<unknown>,
  path: string,
  viaSubschema: boolean,
): ScopeParse => {
  const errors = result.kind === "invalid" ? result.errors : emptyErrors;
  return viaSubschema
    ? { scoped: prefixErrorKeys(errors, path), full: null }
    : {
        scoped: path === "" ? errors : pickScope(errors, [path]),
        full: errors,
      };
};

// Drop every entry of `prev` that a full-form parse did not report. The
// parse is the truth for the live values, so an entry it is silent on is
// stale however it got there. The canonical case is a discriminated union
// whose discriminant changes under a field-scoped pass (the select's own
// change validation): that pass replaces only the keys under the
// discriminant, so the OLD variant's errors (payment.cardNumber after the
// switch to paypal) survived until a full validate() happened to run, and
// useIsValid read false for a form the schema accepted. Pruning never ADDS
// an entry outside the scope: a full parse run on behalf of one field still
// surfaces nothing for fields the user has not reached.
// A key present in both maps takes the parse's CURRENT list: a cross-field
// rule that keys a dynamic message onto another field ("must equal 2"
// after a changed to 2) used to keep the old message there, since only
// absence was read from the full map. reuseErrorRefs keeps list identity
// when the messages are equal.
const pruneUnreported = (prev: ErrorMap, full: ErrorMap): ErrorMap => {
  const entries = Object.entries(prev);
  const kept = entries.filter(([k]) => Object.hasOwn(full, k));
  const unchanged =
    kept.length === entries.length &&
    kept.every(([k, list]) => full[k] === list);
  return unchanged
    ? prev
    : Object.fromEntries(kept.map(([k, list]) => [k, full[k] ?? list]));
};

// The one rule for a list-valued error map handed in by the app: an empty
// (or missing) list is the ABSENCE of an error, never an entry. setError and
// addErrors always dropped those; setErrors, updateState's channel patches
// and restore() kept them, so the same state read valid to useIsValid
// (which skips empty lists), errored to useFormSteps (key presence) and
// `[]` from useField.
const dropEmptyLists = (map: ErrorMap): ErrorMap => {
  const entries = Object.entries(map);
  const kept = entries.filter(
    ([, list]) => list !== undefined && list.length > 0,
  );
  return kept.length === entries.length ? map : Object.fromEntries(kept);
};

// The one merge rule between the two error channels: the schema's message
// wins at a key (it re-judged the same value the server did), server entries
// show where the schema is silent. Returns the schema map's identity when
// the server channel adds nothing.
const mergeErrorChannels = (schema: ErrorMap, server: ErrorMap): ErrorMap => {
  // Own-key check, not `schema[k] === undefined`: for a runtime-built key
  // like "__proto__" the bare read returns Object.prototype (never
  // undefined), which would silently drop the server entry from the merge.
  const extra = Object.entries(server).filter(
    ([k]) => !Object.hasOwn(schema, k),
  );
  return extra.length === 0
    ? schema
    : { ...schema, ...Object.fromEntries(extra) };
};

type ErrorChannels = Readonly<{
  errors: ErrorMap;
  schemaErrors: ErrorMap;
  serverErrors: ErrorMap;
}>;

// The one way error state is written: patch a channel (or both) and the
// user-visible `errors` map is re-derived, reusing per-key refs so
// identity-based subscribers don't re-fire.
const errorChannels = (
  state: ErrorChannels,
  patch: Readonly<{ schemaErrors?: ErrorMap; serverErrors?: ErrorMap }>,
): ErrorChannels => {
  const schemaErrors = patch.schemaErrors ?? state.schemaErrors;
  const serverErrors = patch.serverErrors ?? state.serverErrors;
  // Unchanged channels mean an unchanged merge — skip it, so no-op writes
  // (every keystroke with an empty server channel) don't rescan the map.
  if (
    schemaErrors === state.schemaErrors &&
    serverErrors === state.serverErrors
  ) {
    return { errors: state.errors, schemaErrors, serverErrors };
  }
  return {
    schemaErrors,
    serverErrors,
    errors: reuseErrorRefs(
      mergeErrorChannels(schemaErrors, serverErrors),
      state.errors,
    ),
  };
};

// The release contract for a value write at `path`: server entries at the
// path or below go (that subtree was replaced), entries at ancestors go too
// (container verdicts are stale), and a runtime "" path (the imperative
// surface is string-typed) releases everything.
const releaseSpine = <V>(
  map: Readonly<Record<string, V>>,
  path: string,
): Readonly<Record<string, V>> =>
  path === "" ? {} : releaseAncestorEntries(omitScope(map, [path]), path);

// A bulk values write releases only the verdicts whose value slice actually
// changed — a server error on an untouched field survives a setValues that
// rewrites its siblings. The "" entry compares the whole values object, so
// any change releases a form-level verdict.
const releaseChangedSlices = <V>(
  map: Readonly<Record<string, V>>,
  prevValues: unknown,
  nextValues: unknown,
): Readonly<Record<string, V>> => {
  const entries = Object.entries(map);
  const kept = entries.filter(([k]) =>
    valuesEqual(getAtPath(prevValues, k), getAtPath(nextValues, k)),
  );
  return kept.length === entries.length ? map : Object.fromEntries(kept);
};

type UnreadableMap = Readonly<Record<string, UnreadableInput>>;

const noUnreadable: UnreadableMap = Object.freeze({});

// D infers as a LITERAL from `options.pathDepth` (the `D extends PathDepth`
// constraint is a union of literals, so inference stays literal); when the
// option is omitted, D falls back to the default budget of 9. An
// out-of-range literal (26, -1) or a `number`-typed variable fails the
// constraint here, at the call site.
//
// NoInfer on the RETURNED depth: `options.pathDepth` is D's only inference
// site on purpose. Without it, `createFormHooks(createForm(schema, opts),
// name)` inferred the inner D from the outer call's contextual return type,
// whose own D was still unresolved, so D became the whole PathDepth union
// and every depth-typed bound hook (useXField, useXFieldArray, useXIsDirty)
// collapsed its path argument to never. The const-form shape the docs
// show never hit it; the inline one did.
export const createForm = <
  TSchema extends z.ZodType,
  D extends PathDepth = DefaultPathDepth,
>(
  schema: TSchema,
  options: CreateFormOptions<TSchema, D>,
): Form<TSchema, NoInfer<D>> => {
  type Values = z.input<TSchema>;

  const initialMode: ValidationMode = options.mode ?? "onBlur";
  // Every value write shares one schema-derived answer for "what container
  // does an absent slot get" (see setAtPath): built once per form, called
  // only when a write has to create a container.
  const kindAt = containerKindAt(schema);
  const initialReValidateMode: ValidationMode =
    options.reValidateMode ?? "onChange";

  const initial: FormState<Values> = {
    values: options.initialValues,
    initialValues: options.initialValues,
    errors: emptyErrors,
    schemaErrors: emptyErrors,
    serverErrors: emptyErrors,
    unreadable: noUnreadable,
    touched: emptyBools,
    isSubmitting: false,
    submitCount: 0,
    isValidating: emptyBools,
    isValidatingForm: false,
    mode: initialMode,
    reValidateMode: initialReValidateMode,
  };

  // The devtools middleware is opt-in and otherwise absent — a plain store
  // has zero overhead. `enabled` stays true when opted in even in
  // production builds: opting in IS the signal, and without the browser
  // extension the middleware is inert anyway.
  const store =
    options.devtools === undefined || options.devtools === false
      ? createStore<FormState<Values>>(() => initial)
      : createStore<FormState<Values>>()(
          devtools(() => initial, {
            name:
              typeof options.devtools === "string"
                ? options.devtools
                : "formstand",
            // Non-production only, matching zustand's own devtools default:
            // opting in during development must NOT stream every keystroke to
            // an end user who happens to have the extension installed, where
            // a module-singleton form's unbounded time-travel history is a
            // real memory + serialization cost. Fail-closed gate: a runtime
            // without a readable NODE_ENV (CDN/ESM, Deno, a worker) reads as
            // production here, unlike the console-warning gate.
            enabled: isDevToolsBuild(),
          }),
        );

  // The error lists this form wrote for unreadable text, so releasing the
  // text can take its message along without touching an error the schema
  // raised at the same path (a sanctioned ref cache, like subschemaCache).
  const unreadableLists = new WeakSet<readonly string[]>();

  const unreadableOf = (state: FormState<Values>): UnreadableMap =>
    state.unreadable ?? noUnreadable;

  // The errors standing for unreadable text at or under `paths` ("" is the
  // whole form). Overlaid on the outcome of every parse: the schema only ever
  // sees the last readable value, and would pass it.
  const unreadableErrors = (
    paths: readonly string[],
    state: FormState<Values> = store.getState(),
  ): ErrorMap =>
    Object.fromEntries(
      Object.entries(unreadableOf(state))
        .filter(([key]) => paths.some((p) => p === "" || isPathOrChild(key, p)))
        .map(([key, { text, message }]) => {
          const list =
            message === undefined
              ? wordsForUnreadable(schema, key, state.values, text)
              : [message];
          unreadableLists.add(list);
          return [key, list];
        }),
    );

  const withUnreadable = <T>(
    result: SettledValidationResult<T>,
    state?: FormState<Values>,
  ): SettledValidationResult<T> => {
    const extra = unreadableErrors([""], state);
    return Object.keys(extra).length === 0
      ? result
      : {
          kind: "invalid",
          errors: {
            ...(result.kind === "invalid" ? result.errors : {}),
            ...extra,
          },
        };
  };

  const scopedWithUnreadable = (
    parse: ScopeParse,
    path: string,
  ): ScopeParse => {
    const extra = unreadableErrors([path]);
    return Object.keys(extra).length === 0
      ? parse
      : { ...parse, scoped: { ...parse.scoped, ...extra } };
  };

  // Swap the unreadable map, dropping the messages of the entries that left.
  // `schemaErrors` is the channel as the caller is about to write it.
  const releaseUnreadable = (
    state: FormState<Values>,
    next: UnreadableMap,
    schemaErrors: ErrorMap = state.schemaErrors,
  ): Readonly<{ unreadable: UnreadableMap; schemaErrors: ErrorMap }> => {
    if (next === unreadableOf(state)) return { unreadable: next, schemaErrors };
    const orphaned = new Set(
      Object.entries(schemaErrors)
        .filter(
          ([key, list]) =>
            unreadableLists.has(list) && !Object.hasOwn(next, key),
        )
        .map(([key]) => key),
    );
    return {
      unreadable: next,
      schemaErrors:
        orphaned.size === 0 ? schemaErrors : omitKeys(schemaErrors, orphaned),
    };
  };

  // A full pass replaces the schema channel wholesale; the server channel is
  // untouched, which is the whole preservation story — a background pass
  // can't wipe a server verdict because it never writes that channel.
  const commitFullPass = (
    state: FormState<Values>,
    next: ErrorMap,
  ): ErrorChannels =>
    errorChannels(state, {
      schemaErrors: reuseErrorRefs(next, state.schemaErrors),
    });

  const validate = (): ValidationResult<z.output<TSchema>> => {
    if (asyncScopes.has("")) {
      return { kind: "pending", promise: validateAsyncOnForm() };
    }
    try {
      const result = withUnreadable(
        validateSyncLatched("", schema, store.getState().values),
      );
      store.setState((state) => ({
        ...state,
        ...commitFullPass(
          state,
          result.kind === "invalid" ? result.errors : emptyErrors,
        ),
      }));
      return result;
    } catch (e) {
      if (isAsyncRequiredError(e)) {
        return { kind: "pending", promise: validateAsyncOnForm() };
      }
      throw e;
    }
  };

  const validateFields = (
    paths: readonly string[],
  ): FieldsValidationResult => {
    if (paths.length === 0) return { kind: "valid" };
    // A "" path means whole-form scope (only reachable past the FieldPath
    // type, e.g. runtime-built path lists): delegate to the full pass so
    // manual errors are preserved, mirroring validateField("").
    if (paths.some((p) => p === "")) {
      const result = validate();
      return result.kind === "pending"
        ? { kind: "pending", promise: result.promise.then(settledFormResult) }
        : settledFormResult(result);
    }
    const values = store.getState().values;
    // Fast path: when every requested path extracts a subschema, parse
    // just those slots instead of the whole form (a wizard step on a
    // 200-field schema stops paying for the other 190 fields per click).
    // This matches the full parse EXACTLY because extraction bailing is
    // what guards cross-field rules: fieldSchemaAtPath returns null when
    // any traversed level carries refinements or wrappers, so an
    // ancestor refine that could key errors into these paths forces the
    // full parse below.
    const scopes = paths.map((path) => ({
      path,
      scope: fieldScopeFor(path, values),
    }));
    const allViaSubschema = scopes.every(
      ({ scope }) =>
        scope.kind === "skip" ||
        (scope.kind === "parse" && scope.viaSubschema),
    );
    // Scopes already latched as async-requiring go straight to the async
    // pass. Skip scopes parse nothing and contribute no latch key — a
    // latched full-form "" must not divert a batch whose parses are all
    // sync subschemas (or nothing at all).
    const anyLatched = allViaSubschema
      ? scopes.some(
          ({ path, scope }) =>
            scope.kind === "parse" && asyncScopes.has(path),
        )
      : asyncScopes.has("");
    if (anyLatched) {
      return { kind: "pending", promise: validateFieldsAsync(paths) };
    }
    try {
      if (allViaSubschema) {
        const parsed = scopes.reduce<ErrorMap>(
          (acc, { path, scope }) =>
            scope.kind === "skip"
              ? acc
              : {
                  ...acc,
                  ...scopeParse(
                    validateSyncLatched(path, scope.schema, scope.value),
                    path,
                    true,
                  ).scoped,
                },
          {},
        );
        const merged = { ...parsed, ...unreadableErrors(paths) };
        store.setState((state) => ({
          ...state,
          ...commitScopedErrors(state, merged, paths, null),
        }));
        return settledFields(merged);
      }
      const result = withUnreadable(validateSyncLatched("", schema, values));
      const fullErrors =
        result.kind === "invalid" ? result.errors : emptyErrors;
      const requestedErrors = pickScope(fullErrors, paths);
      store.setState((state) => ({
        ...state,
        ...commitScopedErrors(state, requestedErrors, paths, fullErrors),
      }));
      return settledFields(requestedErrors);
    } catch (e) {
      if (isAsyncRequiredError(e)) {
        return { kind: "pending", promise: validateFieldsAsync(paths) };
      }
      throw e;
    }
  };

  // How to validate one field: parse its extracted subschema against the
  // slot's value when the path is reachable through check-free objects/
  // arrays, parse the full form filtered to the path's scope otherwise (so
  // cross-field refinements targeting the path still land), or skip when the
  // path addresses no slot (an out-of-range array index — parsing the
  // subschema against undefined would fabricate an error no full-form parse
  // produces). One "parse" variant carries the whole triple so the sync and
  // async passes cannot diverge arm-by-arm.
  type FieldScope =
    | Readonly<{ kind: "skip" }>
    | Readonly<{
        kind: "parse";
        schema: z.ZodType;
        value: unknown;
        viaSubschema: boolean;
      }>;

  // Scopes whose sync parse has hit an async refinement. The schema is fixed
  // for the form's lifetime, so once a scope requires async parsing it always
  // will — remember it and go straight to the async pass instead of paying a
  // doomed sync parse per validation (per keystroke in onChange mode). Keyed
  // like the parses themselves: "" for full-form, the path for subschema
  // parses. A sanctioned mutable-ref cache, like subschemaCache below.
  const asyncScopes = new Set<string>();

  // validateSync, latching the scope when its parse turns out to need async
  // — the caller still routes the rethrown error to the async pass.
  const validateSyncLatched = <S extends z.ZodType>(
    key: string,
    scopeSchema: S,
    value: z.input<S>,
  ): SettledValidationResult<z.output<S>> => {
    try {
      return validateSync(scopeSchema, value);
    } catch (e) {
      if (isAsyncRequiredError(e)) asyncScopes.add(key);
      throw e;
    }
  };

  // The subschema for a path is a pure function of the form's fixed schema —
  // cache it so per-keystroke validation doesn't re-walk the schema.
  const subschemaCache = new Map<string, z.ZodType | null>();
  const subschemaAt = (path: string): z.ZodType | null => {
    const cached = subschemaCache.get(path);
    if (cached !== undefined) return cached;
    const sub = fieldSchemaAtPath(schema, path);
    subschemaCache.set(path, sub);
    return sub;
  };

  // Field validation on a path the schema cannot contain silently returns
  // valid — easy to hit through the docs-sanctioned casts for runtime-built
  // paths. Warn once per path per form (a sanctioned mutable-ref cache, like
  // subschemaCache above: checked paths never need re-walking).
  const checkedSchemaPaths = new Set<string>();
  const warnMissingSchemaPath = (fn: string, path: string): void => {
    if (path === "" || checkedSchemaPaths.has(path)) return;
    checkedSchemaPaths.add(path);
    if (!schemaHasPath(schema, path)) {
      console.warn(
        `[formstand] ${fn}("${path}"): path does not exist in the schema — result will always be valid.`,
      );
    }
  };

  const fieldScopeFor = (path: string, values: Values): FieldScope => {
    const sub = path === "" ? null : subschemaAt(path);
    if (sub === null) {
      return { kind: "parse", schema, value: values, viaSubschema: false };
    }
    const slot = slotAtPath(values, path);
    return slot.exists
      ? { kind: "parse", schema: sub, value: slot.value, viaSubschema: true }
      : { kind: "skip" };
  };

  const parseScopeAsync = async (
    path: string,
    scope: FieldScope,
  ): Promise<ScopeParse> =>
    scopedWithUnreadable(
      scope.kind === "skip"
        ? noScopeErrors
        : scopeParse(
            await validateAsync(scope.schema, scope.value),
            path,
            scope.viaSubschema,
          ),
      path,
    );

  // Whether the value an async pass judged is no longer the live one. A
  // subschema scope parsed ONLY its slot, so only that slot's identity
  // decides: comparing the whole values reference (the old rule) discarded
  // a "username taken" verdict, and cleared its in-flight flag, the moment
  // the user moved on and typed into email while the check was in flight.
  // A full-form scope exists precisely because an ancestor refine may read
  // any field, so the whole reference still decides there. A skip scope
  // parsed nothing against an absent slot; it goes stale only if something
  // has since created that slot.
  const scopeStale = (
    scope: FieldScope,
    path: string,
    valuesAtStart: Values,
    live: Values,
  ): boolean => {
    if (live === valuesAtStart) return false;
    switch (scope.kind) {
      case "skip":
        return slotAtPath(live, path).exists;
      case "parse":
        return scope.viaSubschema
          ? !Object.is(getAtPath(live, path), scope.value)
          : true;
    }
  };

  const slotMoved = (path: string, from: Values, to: Values): boolean =>
    !Object.is(getAtPath(from, path), getAtPath(to, path));

  // The async full parse a field pass falls back to, repeated until it has
  // judged the live values. An ancestor refine may read any field, so a
  // verdict on older values cannot land; dropping it was not an answer
  // either. Nothing ran the check again (the user had already left the
  // field), so on a form with a root refine a "username taken" vanished
  // because the user typed into email, and stayed gone until submit.
  //
  // `wanted` says whether a fresh verdict would still land anywhere: once a
  // newer pass owns the field, or the field itself changed (its own trigger
  // validates that), running the user's check again is wasted. `judged` is
  // the values the errors describe, for the caller's own staleness test: it
  // is not the live one when the loop gave up.
  const parseFullOnLive = async (
    values: Values,
    wanted: (live: Values) => boolean,
    reruns: number = MAX_LIVE_RERUNS,
  ): Promise<
    Readonly<{ result: SettledValidationResult<unknown>; judged: Values }>
  > => {
    const result = await validateAsync(schema, values);
    const live = store.getState().values;
    return live === values || reruns === 0 || !wanted(live)
      ? { result: withUnreadable(result), judged: values }
      : parseFullOnLive(live, wanted, reruns - 1);
  };

  const fieldResult = (scoped: ErrorMap): SettledFieldValidationResult => {
    const messages = Object.values(scoped).flat();
    return messages.length === 0
      ? { kind: "valid" }
      : { kind: "invalid", errors: messages };
  };

  // The plural counterpart: reports the scoped error MAP (entries under the
  // requested paths) rather than one field's flat message list. Every input
  // derives from flattenIssues, which never emits an empty message list, so
  // key presence alone decides validity.
  const settledFields = (scoped: ErrorMap): SettledFieldsValidationResult =>
    Object.keys(scoped).length === 0
      ? { kind: "valid" }
      : { kind: "invalid", errors: scoped };

  // Whole-form ("" path) delegation, shared by the sync and async plural
  // passes so their scoping of a full-pass verdict cannot diverge.
  const settledFormResult = (
    result: SettledValidationResult<z.output<TSchema>>,
  ): SettledFieldsValidationResult =>
    settledFields(result.kind === "invalid" ? result.errors : emptyErrors);

  // The commit rule for any scoped validation: replace the schema-error
  // slice under `paths` and release the server verdicts there — a
  // validation explicitly targeting a scope supersedes the server's word on
  // it. Shared by the singular and plural, sync and async passes so the
  // supersede rule lives exactly once. When the pass ran a FULL parse,
  // `full` carries the whole map and the stale entries outside the scope
  // go with it (pruneUnreported); a subschema pass passes null.
  const commitScopedErrors = (
    state: FormState<Values>,
    scoped: ErrorMap,
    paths: readonly string[],
    full: ErrorMap | null,
  ): ErrorChannels =>
    errorChannels(state, {
      schemaErrors: reuseErrorRefs(
        mergeScopedErrors(
          full === null
            ? state.schemaErrors
            : pruneUnreported(state.schemaErrors, full),
          scoped,
          paths,
        ),
        state.schemaErrors,
      ),
      serverErrors: omitScope(state.serverErrors, paths),
    });

  // How ONE field validation's scoped errors land. validateField("") is a
  // whole-form pass, so it lands like validate() (server channel untouched).
  const commitFieldErrors = (
    state: FormState<Values>,
    parse: ScopeParse,
    path: string,
  ): ErrorChannels =>
    path === ""
      ? commitFullPass(state, parse.scoped)
      : commitScopedErrors(state, parse.scoped, [path], parse.full);

  const validateField = (path: string): FieldValidationResult => {
    warnMissingSchemaPath("validateField", path);
    const scope = fieldScopeFor(path, store.getState().values);
    // Only PARSE scopes consult the latch — a skip scope parses nothing, so
    // it can never require async parsing and settles synchronously (below)
    // even while the full-form "" key is latched. The latch key mirrors
    // what the parse would run: the path for a subschema parse, the full
    // form ("") for a bailed extraction.
    if (
      scope.kind === "parse" &&
      asyncScopes.has(scope.viaSubschema ? path : "")
    ) {
      return { kind: "pending", promise: validateFieldAsync(path) };
    }
    try {
      const parse = scopedWithUnreadable(
        scope.kind === "skip"
          ? noScopeErrors
          : scopeParse(
              validateSyncLatched(
                scope.viaSubschema ? path : "",
                scope.schema,
                scope.value,
              ),
              path,
              scope.viaSubschema,
            ),
        path,
      );
      store.setState((state) => ({
        ...state,
        ...commitFieldErrors(state, parse, path),
      }));
      return fieldResult(parse.scoped);
    } catch (e) {
      if (isAsyncRequiredError(e)) {
        return { kind: "pending", promise: validateFieldAsync(path) };
      }
      throw e;
    }
  };

  const snapshotField = (
    state: FormState<Values>,
    path: string,
  ): FieldSnapshot<unknown> => {
    const value = getAtPath(state.values, path);
    const initialValue = getAtPath(state.initialValues, path);
    const error = entryAt(state.errors, path);
    return {
      value,
      initialValue,
      error,
      firstError: error?.[0],
      touched: flagAt(state.touched, path),
      dirty: isFieldDirty(value, initialValue),
      isValidating: flagAt(state.isValidating, path),
    };
  };

  // Ownership tokens for in-flight async passes (a sanctioned mutable-ref
  // cache, like the subscription refs). Tokens are unique by construction —
  // each claim mints a fresh Symbol — so cleared or reissued keys can never
  // collide with a token an in-flight pass still holds.
  const sequences = new Map<string, symbol>();

  const claimPass = (key: string): symbol => {
    const pass = Symbol(key);
    sequences.set(key, pass);
    return pass;
  };

  // Take the field passes at `path` and below away from whoever is running
  // them, so none of them commits. For a writer that clears those fields'
  // errors and in-flight flags itself: the values-changed guard does not
  // cover it, since a field pass is only stale when ITS slot changed
  // (scopeStale), and the slot can sit unchanged under such a write. The
  // whole-form and submit passes are not field passes and keep their
  // tokens, whatever the path (a runtime "" scopes every field).
  const disownFieldPasses = (path: string): void => {
    [...sequences.keys()]
      .filter(
        (key) =>
          key !== FORM_SEQ_KEY &&
          key !== SUBMIT_SEQ_KEY &&
          (path === "" || isPathOrChild(key, path)),
      )
      .forEach((key) => sequences.delete(key));
  };

  const validateAsyncOnForm = async (): Promise<
    SettledValidationResult<z.output<TSchema>>
  > => {
    const pass = claimPass(FORM_SEQ_KEY);
    const valuesAtStart = store.getState().values;
    store.setState((state) => ({ ...state, isValidatingForm: true }));

    const parsed = await validateAsync(schema, valuesAtStart).catch(
      (error: unknown) => {
        // A throwing refinement (a rejected fetch inside an async refine)
        // rejects the parse itself, and the rejection travels on to the
        // caller as it always did. The flag this pass set is still its
        // own, though: releasing it here is what keeps isValidatingForm
        // from reading true forever after one network failure.
        if (sequences.get(FORM_SEQ_KEY) === pass) {
          store.setState((state) => ({ ...state, isValidatingForm: false }));
        }
        throw error;
      },
    );

    const result = withUnreadable(parsed);

    const live = store.getState();
    const stillOwns = sequences.get(FORM_SEQ_KEY) === pass;
    if (!stillOwns || live.values !== valuesAtStart) {
      if (stillOwns) {
        store.setState((state) => ({ ...state, isValidatingForm: false }));
      }
      return result;
    }

    store.setState((state) => ({
      ...state,
      ...commitFullPass(
        state,
        result.kind === "invalid" ? result.errors : emptyErrors,
      ),
      isValidatingForm: false,
    }));
    return result;
  };

  const validateFieldsAsync = async (
    paths: readonly string[],
  ): Promise<SettledFieldsValidationResult> => {
    if (paths.length === 0) return { kind: "valid" };
    // Whole-form scope: same delegation as validateFields (see above).
    if (paths.some((p) => p === "")) {
      return settledFormResult(await validateAsyncOnForm());
    }
    const passes = new Map(paths.map((p) => [p, claimPass(p)]));
    const valuesAtStart = store.getState().values;
    // Same fast path as the sync plural (see validateFields): when every
    // requested path extracts a subschema, parse just those slots. The
    // async plural used to parse the whole form regardless, so a wizard
    // step (useFormSteps routes through here) paid for every other step's
    // fields, and an unrelated field's async refine ran on every advance.
    // Extraction bailing still guards cross-field rules: one path whose
    // scope does not extract sends the whole batch to the full parse.
    const scopes = paths.map((path) => ({
      path,
      scope: fieldScopeFor(path, valuesAtStart),
    }));
    const allViaSubschema = scopes.every(
      ({ scope }) =>
        scope.kind === "skip" ||
        (scope.kind === "parse" && scope.viaSubschema),
    );
    store.setState((state) => ({
      ...state,
      isValidating: {
        ...state.isValidating,
        ...Object.fromEntries(paths.map((p) => [p, true] as const)),
      },
    }));

    // Whichever parse ran, each path's errors are read back per path: the
    // slot parses (in parallel) by their own key, the full parse scoped to
    // the path. One variant per parse shape, so the two cannot be mixed.
    type BatchParse =
      | Readonly<{ kind: "slots"; byPath: ReadonlyMap<string, ErrorMap> }>
      | Readonly<{ kind: "full"; errors: ErrorMap; judged: Values }>;
    const parseBatch = async (): Promise<BatchParse> =>
      allViaSubschema
        ? {
            kind: "slots",
            byPath: new Map(
              await Promise.all(
                scopes.map(
                  async ({ path, scope }) =>
                    [
                      path,
                      (await parseScopeAsync(path, scope)).scoped,
                    ] as const,
                ),
              ),
            ),
          }
        : {
            kind: "full",
            ...(await parseFullOnLive(valuesAtStart, (live) =>
              scopes.some(
                ({ path, scope }) =>
                  scope.kind === "parse" &&
                  !scope.viaSubschema &&
                  sequences.get(path) === passes.get(path) &&
                  !slotMoved(path, valuesAtStart, live),
              ),
            ).then(({ result, judged }) => ({
              errors: result.kind === "invalid" ? result.errors : emptyErrors,
              judged,
            }))),
          };
    const parsed = await parseBatch().catch((error: unknown) => {
      // Same release-on-rejection rule as the form-level pass: every path
      // this pass still owns gets its flag back before the rejection
      // travels on, so one rejected refine cannot strand a whole step's
      // in-flight flags.
      const stillOwned = new Set(
        paths.filter((p) => sequences.get(p) === passes.get(p)),
      );
      if (stillOwned.size > 0) {
        store.setState((state) => ({
          ...state,
          isValidating: omitKeys(state.isValidating, stillOwned),
        }));
      }
      throw error;
    });
    const errorsFor = (path: string): ErrorMap => {
      switch (parsed.kind) {
        case "slots":
          return parsed.byPath.get(path) ?? emptyErrors;
        case "full":
          return pickScope(parsed.errors, [path]);
      }
    };
    const requestedErrors: ErrorMap = Object.fromEntries(
      paths.flatMap((path) => Object.entries(errorsFor(path))),
    );
    const requested = settledFields(requestedErrors);

    // Three tiers per path: still OWNED (this pass is the latest for it, so
    // it clears the flag it set), and among those still FRESH (its scope's
    // value is the live one, so its verdict lands). A full-form scope is
    // fresh only while the values it judged are the live ones; any scope
    // only while its own slot holds, so an unrelated field changing in
    // flight no longer discards the batch, and a field the user is editing
    // is left to its own trigger even when a rerun judged its new value.
    const live = store.getState();
    const judged = parsed.kind === "full" ? parsed.judged : valuesAtStart;
    const owned = scopes.filter(
      ({ path }) => sequences.get(path) === passes.get(path),
    );
    const fresh = owned
      .filter(
        ({ path, scope }) =>
          !scopeStale(scope, path, judged, live.values) &&
          !slotMoved(path, valuesAtStart, live.values),
      )
      .map(({ path }) => path);
    const ownedKeys = new Set(owned.map(({ path }) => path));
    if (owned.length === 0) return requested;

    store.setState((state) => ({
      ...state,
      ...(fresh.length === 0
        ? {}
        : commitScopedErrors(
            state,
            Object.fromEntries(
              fresh.flatMap((path) => Object.entries(errorsFor(path))),
            ),
            fresh,
            // The prune map describes the values the batch JUDGED.
            // A skip scope (an index into an empty array) still reads as
            // fresh after an unrelated change, so a batch can commit under
            // changed values; pruning with the stale map then dropped
            // errors committed elsewhere in flight (an email error landing
            // while a wizard step with such a path validated). The prune
            // rides only while the whole values reference held.
            parsed.kind === "full" && live.values === judged
              ? parsed.errors
              : null,
          )),
      isValidating: omitKeys(state.isValidating, ownedKeys),
    }));

    return requested;
  };

  const validateFieldAsync = async (
    path: string,
  ): Promise<SettledFieldValidationResult> => {
    warnMissingSchemaPath("validateFieldAsync", path);
    // The root "" is whole-form scope: delegate to the form-level pass so
    // the in-flight flag lands in isValidatingForm — the single slot for
    // whole-form validation — instead of booking an isValidating[""] entry
    // no consumer watches.
    if (path === "") {
      const result = await validateAsyncOnForm();
      return fieldResult(
        result.kind === "invalid" ? result.errors : emptyErrors,
      );
    }
    const pass = claimPass(path);
    const valuesAtStart = store.getState().values;
    const scope = fieldScopeFor(path, valuesAtStart);
    store.setState((state) => ({
      ...state,
      isValidating: { ...state.isValidating, [path]: true },
    }));

    const releaseOwnFlag = (): void => {
      if (sequences.get(path) === pass) {
        store.setState((state) => ({
          ...state,
          isValidating: omitKey(state.isValidating, path),
        }));
      }
    };
    const parsePass = async (): Promise<
      Readonly<{ parse: ScopeParse; judged: Values }>
    > =>
      scope.kind === "parse" && !scope.viaSubschema
        ? parseFullOnLive(
            valuesAtStart,
            (live) =>
              sequences.get(path) === pass &&
              !slotMoved(path, valuesAtStart, live),
          ).then(({ result, judged }) => ({
            parse: scopeParse(result, path, false),
            judged,
          }))
        : {
            parse: await parseScopeAsync(path, scope),
            judged: valuesAtStart,
          };
    const { parse, judged } = await parsePass().catch((error: unknown) => {
      // Release-on-rejection, as in the form-level pass: the "checking"
      // flag a throwing refine would otherwise leave behind is the one
      // every spinner and submit gate on this field reads.
      releaseOwnFlag();
      throw error;
    });

    const live = store.getState();
    const stillOwns = sequences.get(path) === pass;
    if (
      !stillOwns ||
      scopeStale(scope, path, judged, live.values) ||
      slotMoved(path, valuesAtStart, live.values)
    ) {
      releaseOwnFlag();
      return fieldResult(parse.scoped);
    }

    store.setState((state) => ({
      ...state,
      ...commitFieldErrors(state, parse, path),
      isValidating: omitKey(state.isValidating, path),
    }));

    return fieldResult(parse.scoped);
  };

  const applyArrayOp = (
    path: string,
    nextArray: (current: readonly unknown[]) => readonly unknown[],
    mapper: IndexMapper,
    // Validated against the current length before anything mutates — a bad
    // index (arrayRemove(path, -1)) would otherwise corrupt both the array
    // and the re-keyed error/touched maps.
    indexInBounds?: (length: number) => boolean,
  ): void => {
    const current = getAtPath(store.getState().values, path);
    // null passes like undefined: it is the canonical empty of a NULLABLE
    // array field (emptyValue), and the op item types are built on
    // NonNullable<FieldValue<...>> precisely so nullable/optional arrays
    // accept ops — refusing null made those calls typecheck and then
    // silently no-op at runtime. Both empties start the op from [].
    if (current !== undefined && current !== null && !Array.isArray(current)) {
      console.warn(
        `[formstand] array op on "${path}" but the value at that path is not an array (got ${typeof current}). Operation skipped.`,
      );
      return;
    }
    const length = Array.isArray(current) ? current.length : 0;
    if (indexInBounds !== undefined && !indexInBounds(length)) {
      console.warn(
        `[formstand] array op on "${path}" with an out-of-range or non-integer index (length ${length}). Operation skipped.`,
      );
      return;
    }
    const arr: readonly unknown[] = Array.isArray(current) ? current : [];
    const next = nextArray(arr);
    const written = setAtPath(store.getState().values, path, next, kindAt);
    // A write setAtPath refused (an array held inside a class instance or a
    // Date, which it will not rebuild) leaves the values as they were. The
    // rows did not move, so re-keying errors and touched to where they
    // would have gone described an array the form does not hold. setValue
    // has the same guard.
    if (written === store.getState().values) return;
    // The op rebuilds every ancestor's array (spine copy) and re-seats its
    // rows' descendant arrays under new indices — those paths' records no
    // longer describe the arrays now living there. The op's OWN path keeps
    // its records: earlier same-batch ops still chain.
    clearArrayOpsUnder(store, path, true);
    // Record BEFORE the write, from the exact references the write uses:
    // zustand notifies subscribers synchronously inside setState, so a
    // reentrant same-path write would otherwise interleave the log order
    // AND make a post-setState getState() read pair this op's mapping with
    // a `to` spanning two writes — a corrupt record that can replay to
    // wrong row ids. The mapping is the inverted IndexMapper — the same
    // mapper that re-keys errors/touched below, one source of truth.
    // Guards: an op on an absent slot (push into an undefined array) has no
    // prior reference to chain from, and a write setAtPath REFUSES (huge
    // index, non-plain ancestor) must not log a transition the store never
    // performed — value reconciliation covers both.
    if (Array.isArray(current) && getAtPath(written, path) === next) {
      recordArrayOp(store, path, {
        from: current,
        to: next,
        mapping: invertMapper(mapper, current.length, next.length),
      });
    }
    // The flags under the array are dropped below, so the passes they
    // belong to must not commit either. They used to fail the
    // values-changed guard on their own; since a field pass goes stale only
    // when its own slot changes, a pass on "items.0" outlived a push (the
    // row is the same row), and after a remove it committed the removed
    // row's verdict at an index another row now holds, all with the flag
    // already reading "not validating".
    disownFieldPasses(path);
    store.setState((state) => {
      const released = releaseUnreadable(
        state,
        releaseAncestorEntries(
          reKeyByArrayPath(unreadableOf(state), path, mapper),
          path,
        ),
        reKeyByArrayPath(state.schemaErrors, path, mapper),
      );
      return {
        ...state,
        values: written,
        unreadable: released.unreadable,
        ...errorChannels(state, {
          schemaErrors: released.schemaErrors,
          // Server entries on rows follow their rows through the index
          // mapping — a verdict on "items.1.name" is still vouched for after
          // the op moves it to "items.0.name" (that row's value didn't
          // change). Entries at the array itself or an ancestor release: the
          // op changed that value.
          serverErrors: releaseAncestorEntries(
            reKeyByArrayPath(state.serverErrors, path, mapper),
            path,
          ),
        }),
        touched: reKeyByArrayPath(state.touched, path, mapper),
        // Drop (don't re-key) in-flight flags under the array: every pass
        // they belong to was disowned above and never commits — but each
        // pass's cleanup omits its ORIGINAL key, so a re-keyed entry would
        // be orphaned and stick forever. Dropped, the flag is gone now and
        // the cleanup is a harmless no-op.
        isValidating: omitScope(state.isValidating, [path]),
      };
    });
  };

  const inFlight: { count: number; baseline: boolean } = {
    count: 0,
    baseline: false,
  };

  const submit = async (
    onValid: SubmitHandler<TSchema>,
    onInvalidOrOptions?: InvalidSubmitHandler | SubmitOptions,
    positionalOptions?: SubmitOptions,
  ): Promise<SubmitResult<z.output<TSchema>>> => {
    // Both call shapes normalize here (see the Form type): an object in
    // the second slot is the options bag carrying onInvalid; a function
    // (or an omitted slot, `submit(onValid, undefined, { force })`) is
    // the positional shape, whose options sit in the third.
    const submitOptions =
      typeof onInvalidOrOptions === "object"
        ? onInvalidOrOptions
        : positionalOptions;
    const onInvalid =
      typeof onInvalidOrOptions === "function"
        ? onInvalidOrOptions
        : submitOptions?.onInvalid;
    if (inFlight.count > 0 && submitOptions?.force !== true) {
      return { kind: "skipped" };
    }
    if (inFlight.count === 0) {
      inFlight.baseline = store.getState().isSubmitting;
    }
    inFlight.count += 1;
    store.setState((state) => ({
      ...state,
      isSubmitting: true,
      submitCount: state.submitCount + 1,
    }));

    try {
      const pass = claimPass(SUBMIT_SEQ_KEY);
      const stateAtStart = store.getState();
      const valuesAtStart = stateAtStart.values;
      // The unreadable text is part of the snapshot this submit judges, like
      // the values: what is typed after it started belongs to the next one.
      const result = withUnreadable(
        await validateAsync(schema, valuesAtStart),
        stateAtStart,
      );

      // Stale-commit contract (mirrors validateAsyncOnForm's guard): if the
      // values changed while validation was in flight (setValue/reset/
      // adoptValues), the verdict describes a snapshot the form no longer
      // holds — skip every state write (no error commit, no touched marks;
      // that state belongs to the new values). The ownership token catches
      // what the values reference can't: a bare reset() on a pristine form
      // restores the same values reference but clears the token map, and a
      // concurrent submit({ force: true }) re-claims the token — the LAST
      // submit owns the writes. The handlers still run and the result still
      // reports the snapshot's verdict, so callers decide what it means for
      // them.
      const stale =
        sequences.get(SUBMIT_SEQ_KEY) !== pass ||
        store.getState().values !== valuesAtStart;

      if (result.kind === "invalid") {
        if (!stale) {
          store.setState((state) => {
            const committed = commitFullPass(state, result.errors);
            return {
              ...state,
              ...committed,
              // Mark every errored field touched so touched-gated error UIs
              // show something after the canonical first failed submit. The
              // "" key (schema-level refine) has no field to touch.
              touched: {
                ...state.touched,
                ...Object.fromEntries(
                  Object.keys(committed.errors)
                    .filter((k) => k !== "")
                    .map((k) => [k, true]),
                ),
              },
            };
          });
        }
        const merged = stale ? result.errors : store.getState().errors;
        try {
          onInvalid?.(merged);
        } catch (error) {
          // Same contract as a throwing onValid below: a failing caller
          // handler resolves as { kind: "error" }, never a rejection out of
          // a DOM event handler, and onError observes it the same way (it
          // is the hook for "a handler of mine failed", whichever one).
          submitOptions?.onError?.(error);
          return { kind: "error", error };
        }
        return { kind: "invalid", errors: merged };
      }

      if (!stale) {
        store.setState((state) => ({
          ...state,
          ...commitFullPass(state, emptyErrors),
        }));
      }
      try {
        await onValid(result.data);
      } catch (error) {
        // A throwing onValid is the caller's failure, not a validation
        // verdict: resolve with it (so handleSubmit-as-event-handler never
        // leaves an unhandled rejection) and write no error state.
        submitOptions?.onError?.(error);
        return { kind: "error", error };
      }
      return { kind: "valid", data: result.data };
    } finally {
      inFlight.count -= 1;
      if (inFlight.count === 0) {
        const baseline = inFlight.baseline;
        store.setState((state) => ({ ...state, isSubmitting: baseline }));
      }
    }
  };

  // The validateOnMount pass, run at creation and again whenever the form
  // takes a NEW BASELINE (reset(), adoptValues()). The option exists so a
  // validity gate reflects the values the form holds; a rebase replaces
  // those values and clears the errors the creation pass wrote, so a
  // persisted draft adopted over the initial values used to open a
  // useIsValid gate for an invalid draft. Async schemas route themselves:
  // validate() returns a "pending" result whose background pass writes the
  // error map when it settles. Nobody awaits that promise, so a rejecting
  // pass is reported here instead of surfacing as an unhandled rejection
  // with no pointer to the form.
  const judgeBaseline = (): void => {
    if (options.validateOnMount !== true) return;
    const result = validate();
    if (result.kind === "pending") {
      void result.promise.catch(reportBackgroundFailure);
    }
  };
  judgeBaseline();

  return Object.freeze({
    schema,
    store,
    getState: store.getState,
    subscribe: store.subscribe,
    getField: <P extends FieldPath<z.input<TSchema>, D>>(path: P) =>
      getAtPath(store.getState().values, path) as FieldValue<
        z.input<TSchema>,
        P
      >,
    getFieldState: <P extends FieldPath<z.input<TSchema>, D>>(path: P) =>
      snapshotField(store.getState(), path) as FieldSnapshot<
        FieldValue<z.input<TSchema>, P>
      >,
    watchField: <P extends FieldPath<z.input<TSchema>, D>>(
      path: P,
      listener: (
        snapshot: FieldSnapshot<FieldValue<z.input<TSchema>, P>>,
        previous: FieldSnapshot<FieldValue<z.input<TSchema>, P>>,
      ) => void,
    ) => {
      const ref: { current: FieldSnapshot<unknown> } = {
        current: snapshotField(store.getState(), path),
      };
      return store.subscribe((state) => {
        const next = snapshotField(state, path);
        if (!shallowFieldEqual(ref.current, next)) {
          const prev = ref.current;
          ref.current = next;
          listener(
            next as FieldSnapshot<FieldValue<z.input<TSchema>, P>>,
            prev as FieldSnapshot<FieldValue<z.input<TSchema>, P>>,
          );
        }
      });
    },
    watchValue: <P extends FieldPath<z.input<TSchema>, D>>(
      path: P,
      listener: (
        value: FieldValue<z.input<TSchema>, P>,
        previous: FieldValue<z.input<TSchema>, P>,
      ) => void,
    ) => {
      const ref: { current: unknown } = {
        current: getAtPath(store.getState().values, path),
      };
      return store.subscribe((state) => {
        const next = getAtPath(state.values, path);
        if (!Object.is(ref.current, next)) {
          const prev = ref.current;
          ref.current = next;
          listener(
            next as FieldValue<z.input<TSchema>, P>,
            prev as FieldValue<z.input<TSchema>, P>,
          );
        }
      });
    },
    watchValues: (listener) => {
      const ref: { current: Values } = { current: store.getState().values };
      return store.subscribe((state) => {
        if (state.values !== ref.current) {
          const prev = ref.current;
          ref.current = state.values;
          listener(state.values, prev);
        }
      });
    },
    setValue: (path: string, value: unknown) => {
      // Identity guard: writing the value already at the path is a FULL
      // no-op — same state reference, no values rebuild, no dirty/error
      // recompute, no subscriber notifications. Without it, every no-op
      // write rebuilt the values spine, so useFormValues re-rendered and
      // watchValues/onValuesChange fired on nothing — and a two-way sync
      // that echoes values back (form A watches form B and vice versa)
      // recursed until the stack overflowed. Object.is matches the
      // library's other change detectors (watchValue, useStore); note it
      // also skips the server-error release and op-log clearing below —
      // deliberately, since no value changed. One carve-out: an
      // `undefined` write only no-ops when the slot actually EXISTS —
      // writing undefined over an absent key CREATES the key (a real
      // change: key-count dirtiness, the persisted shape), so it must
      // still go through. A non-undefined Object.is match implies the own
      // slot exists (reads are own-key only), so the walk runs for
      // undefined writes alone.
      const currentValues = store.getState().values;
      if (
        Object.is(getAtPath(currentValues, path), value) &&
        (value !== undefined || hasOwnSlot(currentValues, path))
      ) {
        return;
      }
      // A write the path walker REFUSES (a string key into an array, a key
      // through a Date) hands the same values back; treat it as the no-op
      // its warning announces, like the identity guard above.
      const next = setAtPath(currentValues, path, value, kindAt);
      if (next === currentValues) return;
      // A value write outside the array ops breaks every op chain whose
      // array it could rebuild — drop those records at the source so a
      // stale (or recurring, e.g. reset-restored) array reference can never
      // falsely chain against them.
      clearArrayOpsUnder(store, path);
      store.setState((state) => {
        const { unreadable, schemaErrors } = releaseUnreadable(
          state,
          releaseSpine(unreadableOf(state), path),
        );
        return {
          ...state,
          values: next,
          unreadable,
          ...errorChannels(state, {
            schemaErrors,
            serverErrors: releaseSpine(state.serverErrors, path),
          }),
        };
      });
    },
    setValues: (next) => {
      clearArrayOpsUnder(store, "");
      store.setState((state) => {
        const { unreadable, schemaErrors } = releaseUnreadable(
          state,
          releaseChangedSlices(unreadableOf(state), state.values, next),
        );
        return {
          ...state,
          values: next,
          unreadable,
          ...errorChannels(state, {
            schemaErrors,
            serverErrors: releaseChangedSlices(
              state.serverErrors,
              state.values,
              next,
            ),
          }),
        };
      });
    },
    setTouched: (path: string, touched: boolean = true) =>
      store.setState((state) => ({
        ...state,
        touched: { ...state.touched, [path]: touched },
      })),
    setSubmitting: (value) =>
      store.setState((state) => ({ ...state, isSubmitting: value })),
    setMode: (mode) => store.setState((state) => ({ ...state, mode })),
    setReValidateMode: (reValidateMode) =>
      store.setState((state) => ({ ...state, reValidateMode })),
    setError: (path: string, errors: string | readonly string[]) => {
      const list = typeof errors === "string" ? [errors] : errors;
      store.setState((state) => ({
        ...state,
        ...errorChannels(state, {
          serverErrors:
            list.length === 0
              ? omitKey(state.serverErrors, path)
              : { ...state.serverErrors, [path]: list },
        }),
      }));
    },
    setErrors: (errors) =>
      store.setState((state) => ({
        ...state,
        ...errorChannels(state, { serverErrors: dropEmptyLists(errors) }),
      })),
    addErrors: (errors) =>
      store.setState((state) => {
        // Two passes over the incoming map, not a per-entry fold: the old
        // reduce spread (or omitKey-rebuilt) the whole channel once per
        // entry, quadratic in the number of server fields. Object.fromEntries
        // and the spread define computed keys as own properties, so a
        // server field named "__proto__" still lands like everywhere else.
        const entries = Object.entries(errors);
        const removed = new Set(
          entries
            .filter(([, list]) => list === undefined || list.length === 0)
            .map(([key]) => key),
        );
        const added = Object.fromEntries(
          entries.filter(([, list]) => list !== undefined && list.length > 0),
        );
        return {
          ...state,
          ...errorChannels(state, {
            serverErrors: {
              ...omitKeys(state.serverErrors, removed),
              ...added,
            },
          }),
        };
      }),
    clearErrors: (path?: string) =>
      store.setState((state) => {
        // Clears both channels (schema errors return on the next validation
        // pass). A field path also clears its descendants ("items" covers
        // "items.0.name"), consistent with field-scoped validation; the root
        // "" is a single key (the schema-level refine slot, symmetric with
        // setError("")); clearing everything is clearErrors() with no
        // argument.
        const scrub = (map: ErrorMap): ErrorMap =>
          path === undefined ? emptyErrors : omitScope(map, [path]);
        return {
          ...state,
          ...errorChannels(state, {
            schemaErrors: scrub(state.schemaErrors),
            serverErrors: scrub(state.serverErrors),
          }),
        };
      }),
    setUnreadable: (path: string, input: UnreadableInput | null) => {
      store.setState((state) => {
        const current = unreadableOf(state);
        if (input === null && !Object.hasOwn(current, path)) return state;
        const { unreadable, schemaErrors } = releaseUnreadable(
          state,
          input === null
            ? omitKey(current, path)
            : { ...current, [path]: input },
        );
        return {
          ...state,
          unreadable,
          ...errorChannels(state, { schemaErrors }),
        };
      });
      return () =>
        store.setState((state) => {
          const current = unreadableOf(state);
          const mine = Object.keys(current).find((k) => current[k] === input);
          if (mine === undefined) return state;
          const { unreadable, schemaErrors } = releaseUnreadable(
            state,
            omitKey(current, mine),
          );
          return {
            ...state,
            unreadable,
            ...errorChannels(state, { schemaErrors }),
          };
        });
    },
    updateState: (updater) => {
      // The updater runs against the current state OUTSIDE setState so the
      // op-log decision below can precede the notification: subscribers
      // derive array row ids synchronously inside setState, and a values
      // patch that reintroduces an earlier array reference (a snapshot of
      // values taken before an op) would otherwise chain the op's stale
      // record against it during that notification, then have the log
      // cleared too late to matter. Same ordering setValues/adoptValues
      // keep. Semantically identical to setState(updater): both read the
      // same synchronous state.
      const state = store.getState();
      const patch: Partial<FormState<Values>> = updater(state);
      if (Object.keys(patch).length === 0) return;
      // Spread-style updaters carry `errors` with its current reference —
      // only a genuinely foreign map (a plain-JS write; TS forbids it via
      // the patch type) earns the warning.
      if (patch.errors !== undefined && patch.errors !== state.errors) {
        console.warn(
          "[formstand] `errors` is derived from schemaErrors/serverErrors — patch those channels instead; the direct `errors` patch is ignored.",
        );
      }
      // Re-derive against the CURRENT merged map (not the patched one), so
      // an ignored `errors` patch can't leak even its object identity into
      // state and re-fire identity-based subscribers.
      const next = { ...state, ...patch };
      // A values patch is a chain-breaking write like setValues.
      if (next.values !== state.values) {
        clearArrayOpsUnder(store, "");
      }
      // A values patch is also a bulk write under the documented release
      // contract (FormState.serverErrors: an entry releases when the value
      // on its spine changes), so it releases exactly what setValues
      // releases: the entries whose slice actually changed. An explicit
      // serverErrors patch in the same call wins as given, which is what
      // setValues followed by setErrors would leave behind: the caller is
      // stating the channel for the new values.
      const serverErrors =
        patch.serverErrors !== undefined
          ? dropEmptyLists(patch.serverErrors)
          : next.values !== state.values
            ? releaseChangedSlices(state.serverErrors, state.values, next.values)
            : state.serverErrors;
      const released = releaseUnreadable(
        state,
        patch.unreadable ??
          (next.values !== state.values
            ? releaseChangedSlices(
                unreadableOf(state),
                state.values,
                next.values,
              )
            : unreadableOf(state)),
        patch.schemaErrors === undefined
          ? state.schemaErrors
          : dropEmptyLists(patch.schemaErrors),
      );
      store.setState(() => ({
        ...next,
        unreadable: released.unreadable,
        ...errorChannels(state, {
          schemaErrors: released.schemaErrors,
          serverErrors,
        }),
      }));
    },
    adoptValues: (values) => {
      // Rebasing values invalidates any in-flight async validation (the
      // values-reference guard drops its write), so the per-path ownership
      // tokens can be released too rather than growing without bound.
      sequences.clear();
      clearArrayOpsUnder(store, "");
      store.setState((state) => ({
        ...state,
        values,
        initialValues: values,
        unreadable: noUnreadable,
        ...errorChannels(state, {
          schemaErrors: emptyErrors,
          serverErrors: emptyErrors,
        }),
        // Clearing `sequences` disowns every in-flight pass, including its
        // flag cleanup (the ownership check fails, so it never writes) —
        // clear the flags here too, mirroring reset(), or they'd stick.
        isValidating: emptyBools,
        isValidatingForm: false,
      }));
      judgeBaseline();
    },
    reset: (nextInitial, resetOptions) => {
      sequences.clear();
      // A submit still running keeps its count, so the next submit() is
      // skipped until it settles: isSubmitting says so below, as restore()
      // has it, where a bare false left the button enabled over a submit
      // that then did nothing. What the running submit puts back when it
      // settles is false, not a setSubmitting(true) from before the reset.
      inFlight.baseline = false;
      // reset can restore the exact initialValues REFERENCE, so stale
      // records must go before an old array reference recurs and falsely
      // chains against them.
      clearArrayOpsUnder(store, "");
      store.setState((state) => {
        // Merge only when both sides are plain records; a partial for an
        // array/scalar-rooted schema replaces wholesale (spreading an array
        // into {...} would corrupt the values shape).
        const init: typeof state.initialValues =
          nextInitial === undefined
            ? state.initialValues
            : isPlainObject(state.initialValues) && isPlainObject(nextInitial)
              ? ({
                  ...state.initialValues,
                  ...nextInitial,
                } as typeof state.initialValues)
              : (nextInitial as typeof state.initialValues);
        return {
          ...state,
          values: init,
          initialValues: init,
          // The text goes even under keepErrors, and its message with it: the
          // inputs show the reset values again.
          unreadable: noUnreadable,
          ...(resetOptions?.keepErrors === true
            ? errorChannels(state, {
                schemaErrors: releaseUnreadable(state, noUnreadable)
                  .schemaErrors,
              })
            : errorChannels(state, {
                schemaErrors: emptyErrors,
                serverErrors: emptyErrors,
              })),
          touched:
            resetOptions?.keepTouched === true ? state.touched : emptyBools,
          isSubmitting: inFlight.count > 0,
          submitCount:
            resetOptions?.keepSubmitCount === true ? state.submitCount : 0,
          isValidating: emptyBools,
          isValidatingForm: false,
        };
      });
      // keepErrors asks for the error map as it was; the baseline pass
      // would overwrite it with the initial values' verdict.
      if (resetOptions?.keepErrors !== true) judgeBaseline();
    },
    resetField: (path: string) => {
      // slotAtPath, not getAtPath: a path addressing NO slot in
      // initialValues (an out-of-range array index — an appended row past
      // the initial length, or a path through an absent ancestor) must not
      // be "reset" by writing undefined into the values tree — that would
      // leave a mid-array hole ([rowA, undefined]) that crashes row renders
      // and fails the schema. The value stays as-is; the field state still
      // clears. A key merely absent on an initial plain record IS an
      // addressable slot: resetting it writes the legitimate empty
      // undefined, exactly as before.
      const initialSlot = slotAtPath(
        store.getState().initialValues,
        path,
      );
      if (!initialSlot.exists) {
        console.warn(
          `[formstand] resetField("${path}"): path has no initial value (e.g. an appended array row); value left unchanged, field state cleared.`,
        );
      }
      if (initialSlot.exists) {
        // A restored initial slice can carry array references the op log
        // has already seen (chain-breaking write, like setValue).
        clearArrayOpsUnder(store, path);
      }
      // The error and the in-flight flag are cleared below; a pass still
      // running on this field would write its error straight back. It is
      // not stale by its own lights when the field already held its
      // initial value, or has no initial slot to return to.
      disownFieldPasses(path);
      store.setState((state) => ({
        ...state,
        values: initialSlot.exists
          ? setAtPath(state.values, path, initialSlot.value, kindAt)
          : state.values,
        unreadable: releaseSpine(unreadableOf(state), path),
        // A runtime "" path scopes the whole form (the imperative surface is
        // string-typed even though FieldPath excludes ""). Server entries
        // follow the setValue release contract (releaseSpine).
        ...errorChannels(state, {
          schemaErrors:
            path === "" ? emptyErrors : omitScope(state.schemaErrors, [path]),
          serverErrors: releaseSpine(state.serverErrors, path),
        }),
        touched:
          path === "" ? emptyBools : omitScope(state.touched, [path]),
        isValidating:
          path === "" ? emptyBools : omitScope(state.isValidating, [path]),
      }));
    },
    validate,
    validateField,
    validateFields,
    validateAsync: validateAsyncOnForm,
    validateFieldAsync,
    validateFieldsAsync,
    submit,
    arrayPush: (path: string, item: unknown) =>
      applyArrayOp(path, (arr) => [...arr, item], identityMapper),
    arrayRemove: (path: string, index: number) =>
      applyArrayOp(
        path,
        (arr) => [...arr.slice(0, index), ...arr.slice(index + 1)],
        removeAt(index),
        (len) => Number.isInteger(index) && index >= 0 && index < len,
      ),
    arrayInsert: (path: string, index: number, item: unknown) =>
      applyArrayOp(
        path,
        (arr) => [...arr.slice(0, index), item, ...arr.slice(index)],
        insertAt(index),
        (len) => Number.isInteger(index) && index >= 0 && index <= len,
      ),
    arrayMove: (path: string, from: number, to: number) =>
      applyArrayOp(
        path,
        (arr) => {
          const without = [...arr.slice(0, from), ...arr.slice(from + 1)];
          return [...without.slice(0, to), arr[from], ...without.slice(to)];
        },
        moveFromTo(from, to),
        (len) =>
          Number.isInteger(from) &&
          Number.isInteger(to) &&
          from >= 0 &&
          from < len &&
          to >= 0 &&
          to < len,
      ),
    arraySwap: (path: string, a: number, b: number) =>
      applyArrayOp(
        path,
        (arr) => arr.map((v, i) => (i === a ? arr[b] : i === b ? arr[a] : v)),
        swapIndices(a, b),
        (len) =>
          Number.isInteger(a) &&
          Number.isInteger(b) &&
          a >= 0 &&
          a < len &&
          b >= 0 &&
          b < len,
      ),
    handleSubmit:
      (
        onValid: SubmitHandler<TSchema>,
        onInvalidOrOptions?: InvalidSubmitHandler | SubmitOptions,
        positionalOptions?: SubmitOptions,
      ) =>
      async (event?: { preventDefault: () => void }) => {
        event?.preventDefault();
        const opts =
          typeof onInvalidOrOptions === "object"
            ? onInvalidOrOptions
            : positionalOptions;
        const result = await submit(
          onValid,
          onInvalidOrOptions,
          positionalOptions,
        );
        // The event-handler form is fire-and-forget: nobody reads the
        // resolved result, so a save failure with no onError handler
        // would otherwise vanish COMPLETELY — no state, no rejection, no
        // log — and the button just re-enables. Dev builds say so once
        // per occurrence; production stays silent by design (resolving
        // instead of rejecting is the documented contract).
        if (
          result.kind === "error" &&
          opts?.onError === undefined &&
          isDevBuild()
        ) {
          console.warn(
            "[formstand] submit handler threw and nothing observed it — the form shows no feedback. Pass { onError } to handleSubmit (or setError inside your handler):",
            result.error,
          );
        }
        return result;
      },
    diff: () => {
      const state = store.getState();
      return Object.fromEntries(
        dirtyPathsOf(state.values, state.initialValues, "").map((path) => [
          path,
          getAtPath(state.values, path),
        ]),
      );
    },
    dirtyFields: () => {
      const state = store.getState();
      return dirtyPathsOf(state.values, state.initialValues, "");
    },
    snapshot: () => store.getState(),
    restore: (snap) => {
      // A snapshot is a whole state put back, so a pass that started before
      // it judged values the snapshot may not hold. The full-pass guard
      // (values reference) already drops such a write, but a subschema
      // pass compares only its own slot and could still commit a verdict
      // the snapshot never had. Disown every in-flight pass, as reset() and
      // adoptValues() do; the flags are cleared below either way.
      sequences.clear();
      // A snapshot restores PRIOR array references — exactly the recurring
      // references stale op records could falsely chain against.
      clearArrayOpsUnder(store, "");
      store.setState(() => {
        // Snapshots can come from persistence or hand construction: default
        // missing channels (pre-channel shapes) and re-derive the merged map
        // so the errors-is-derived invariant holds at this boundary too —
        // otherwise an inconsistent snapshot renders phantom errors until
        // the next write silently rewrites them (or crashes a channel scan).
        const schemaErrors = dropEmptyLists(snap.schemaErrors ?? emptyErrors);
        const serverErrors = dropEmptyLists(snap.serverErrors ?? emptyErrors);
        return {
          ...snap,
          schemaErrors,
          serverErrors,
          errors: reuseErrorRefs(
            mergeErrorChannels(schemaErrors, serverErrors),
            snap.errors ?? emptyErrors,
          ),
          // In-flight state is owned by live passes, never by snapshots: a
          // snapshotted flag has no pass left to clear it (the pass that set
          // it cleared its ORIGINAL entry when it settled), so restoring one
          // would stick it forever. isSubmitting follows the same rule — a
          // mid-submit snapshot restored later must not disable submit
          // buttons forever, so it reflects the LIVE submit count instead of
          // the snapshotted flag (a live pass's finally still resets it).
          isValidating: emptyBools,
          isValidatingForm: false,
          isSubmitting: inFlight.count > 0,
        };
      });
    },
  }) as Form<TSchema, D>;
};
