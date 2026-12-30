import type { z } from "zod";
import {
  type ContainerKind,
  type ContainerKindAt,
  type PathSegment,
  getAtPath,
  parsePath,
} from "./path";
import type { ErrorMap } from "./types";
import { isZod } from "./zodKinds";

export type SettledValidationResult<TOutput> =
  | Readonly<{ kind: "valid"; data: TOutput }>
  | Readonly<{ kind: "invalid"; errors: ErrorMap }>;

export type ValidationResult<TOutput> =
  | SettledValidationResult<TOutput>
  // Returned by the sync `validate()` when the schema needs async parsing:
  // the async pass has already been started and `promise` resolves with its
  // outcome.
  | Readonly<{
      kind: "pending";
      promise: Promise<SettledValidationResult<TOutput>>;
    }>;

export type SettledFieldValidationResult =
  | Readonly<{ kind: "valid" }>
  | Readonly<{ kind: "invalid"; errors: readonly string[] }>;

export type FieldValidationResult =
  | SettledFieldValidationResult
  | Readonly<{
      kind: "pending";
      promise: Promise<SettledFieldValidationResult>;
    }>;

// The plural (validateFields) mirrors the singular's discriminated shape
// instead of returning boolean | Promise<boolean>: a returned Promise is
// truthy, so the old union let `if (form.validateFields(paths))` silently
// pass a gate the moment the schema gained an async refinement. `errors`
// carries only the entries within the requested paths' scope.
export type SettledFieldsValidationResult =
  | Readonly<{ kind: "valid" }>
  | Readonly<{ kind: "invalid"; errors: ErrorMap }>;

export type FieldsValidationResult =
  | SettledFieldsValidationResult
  | Readonly<{
      kind: "pending";
      promise: Promise<SettledFieldsValidationResult>;
    }>;

const issuePathToFormPath = (path: readonly PropertyKey[]): string =>
  path
    .filter((segment): segment is string | number => typeof segment !== "symbol")
    .join(".");

type FlatIssue = Readonly<{ path: string; message: string }>;

// A failing plain `z.union` produces a single `invalid_union` issue whose real
// per-branch issues live in `issue.errors` with paths relative to the union's
// position. Recurse into them (prefixed with the union's own path) so users
// get field-level messages instead of one generic "Invalid input"; keep the
// union's own message only when no branch supplies anything more specific.
const expandIssue = (
  issue: z.core.$ZodIssue,
  prefix: readonly PropertyKey[],
): readonly FlatIssue[] => {
  const at = [...prefix, ...issue.path];
  if (issue.code === "invalid_union") {
    const nested = issue.errors.flatMap((branch) =>
      branch.flatMap((sub) => expandIssue(sub, at)),
    );
    if (nested.length > 0) return nested;
  }
  return [{ path: issuePathToFormPath(at), message: issue.message }];
};

// Grouped through a Map the reduce itself creates, then materialized once.
// The previous shape rebuilt the accumulator with `{ ...acc, [path]: ... }`
// per issue, which is quadratic in the issue count: 3000 empty rows under
// z.array(z.object({ name: z.string().min(1) })) spent 1.3 s here against
// zod's 7 ms parse. Mutating the Map (and the per-key message list) is the
// sanctioned reduce-accumulator exception, and a Map also sidesteps the
// prototype trap outright: a key of "__proto__" or "constructor" is just a
// key. Object.fromEntries defines every key as an own data property, so the
// returned record carries those keys as own properties too.
export const flattenIssues = (
  issues: readonly z.core.$ZodIssue[],
): ErrorMap =>
  Object.fromEntries(
    issues
      .flatMap((issue) => expandIssue(issue, []))
      .reduce<Map<string, string[]>>((acc, { path, message }) => {
        const existing = acc.get(path);
        if (existing === undefined) {
          acc.set(path, [message]);
        } else if (!existing.includes(message)) {
          // Union branches often repeat the same complaint; drop exact
          // duplicates.
          existing.push(message);
        }
        return acc;
      }, new Map()),
  );

export const validateSync = <TSchema extends z.ZodType>(
  schema: TSchema,
  values: z.input<TSchema>,
): SettledValidationResult<z.output<TSchema>> => {
  const result = schema.safeParse(values);
  return result.success
    ? { kind: "valid", data: result.data }
    : { kind: "invalid", errors: flattenIssues(result.error.issues) };
};

export const validateAsync = async <TSchema extends z.ZodType>(
  schema: TSchema,
  values: z.input<TSchema>,
): Promise<SettledValidationResult<z.output<TSchema>>> => {
  const result = await schema.safeParseAsync(values);
  return result.success
    ? { kind: "valid", data: result.data }
    : { kind: "invalid", errors: flattenIssues(result.error.issues) };
};

// The words for text an input could not read. The schema owns the wording of
// every validation message, so it is asked what it says about the text: a
// z.number() answers with its own type error, a phone regex with the author's
// message, both in the configured locale. A schema that would take the text
// (the input is stricter than it) has no answer, and neither does one that
// needs an async parse; zod's generic message stands in.
//
// That message has to come from zod (the locale and the app's error map live
// there), and the library does not import it (zodKinds.ts). A refinement is a
// schema of its own, so the one a throwaway refine leaves on the author's
// schema says what z.custom(() => false) would, without the author's checks.
export const wordsForUnreadable = (
  schema: z.ZodType,
  path: string,
  values: unknown,
  text: string,
): readonly string[] => {
  const ask = (s: z.ZodType): string | undefined => {
    try {
      const result = validateSync(s, text);
      return result.kind === "invalid"
        ? Object.values(result.errors)[0]?.[0]
        : undefined;
    } catch {
      // An async rule, or a preprocess written for another type.
      return undefined;
    }
  };
  const field = fieldSchemaForIntrospection(schema, path, values);
  const generic = (): string | undefined => {
    const refusal = schema.refine(() => false).def.checks?.at(-1);
    return refusal === undefined ? undefined : ask(refusal as unknown as z.ZodType);
  };
  const words = (field === null ? undefined : ask(field)) ?? generic();
  return [words ?? "Invalid input"];
};

// Told by its message, which is the same across the supported zod range: the class would
// need a runtime import of zod (zodKinds.ts), and with two copies of zod
// loaded the thrown error is not an instance of the imported one anyway.
export const isAsyncRequiredError = (e: unknown): boolean =>
  e instanceof Error &&
  /Encountered Promise during synchronous parse/i.test(e.message);

// For the fire-and-forget entry points (createForm's validateOnMount,
// useField's change and blur triggers): they drop the pending promise, so
// a rejecting pass (an async refine whose fetch failed) would surface as an
// unhandled rejection with no pointer back to the form. The pass has
// already released its in-flight flags by the time this runs; what is
// left is to say where the error came from.
export const reportBackgroundFailure = (error: unknown): void => {
  console.error(
    "[formstand] a background validation pass threw (an async refinement rejected). Its in-flight flags were released. The error:",
    error,
  );
};

// True when `key` is `path` itself or a descendant ("a.b" under "a"). The
// root "" matches only the "" key — whole-form scope is never implicit;
// call sites that want it (validateField(""), focusFirstError's fallback)
// handle the root explicitly instead of inheriting a wildcard.
export const isPathOrChild = (key: string, path: string): boolean =>
  key === path || key.startsWith(`${path}.`);

// Re-key an error map produced by parsing a field's subschema so its keys are
// absolute form paths ("" becomes the field path itself).
export const prefixErrorKeys = (errors: ErrorMap, path: string): ErrorMap =>
  path === ""
    ? errors
    : Object.fromEntries(
        Object.entries(errors).map(([k, v]) => [
          k === "" ? path : `${path}.${k}`,
          v,
        ]),
      );

// The empty representation a field's schema accepts: undefined when the
// field is optional (or the wrappers are unrecognized — undefined is the
// library-wide default empty), null when it is nullable but not optional.
// Lets a cleared input round-trip to a valid blank based on what the schema
// states rather than guessing from runtime values.
//
// Read through a preprocess as well (blankSideOf), which isClearableSchema
// is not. This answers WHICH blank, for a binding that writes one whatever
// the answer: a number input that is emptied has no text to keep. Read at
// the preprocess, `z.preprocess(fn, z.number().nullable())` looked like a
// bare required field and got the fallback undefined, which a nullable
// schema refuses unless `fn` happens to turn it into something else; the
// null its schema states is what `fn` was written to hand on. Whether a
// text input may trade its "" for a blank at all is the other question,
// and stays as it was: see inputSideOf.
//
// Only while nothing in front of the preprocess has answered, though. In
// `z.preprocess(fn, z.string().optional()).nullable()` the nullable takes
// null without running `fn`, which is certain; reading on through gave the
// optional's undefined, which goes to `fn` first (0.26.5 did this, and a
// `(s) => s.trim()` threw on what used to be a valid clear).
export const emptyValueForSchema = (schema: z.ZodType): null | undefined => {
  const walk = (s: z.ZodType, sawNullable: boolean): null | undefined => {
    const taken = sawNullable ? inputSideOf(s) : blankSideOf(s);
    if (isZod(taken, "ZodOptional")) return undefined;
    if (isZod(taken, "ZodNullable")) {
      return walk(taken.unwrap() as z.ZodType, true);
    }
    return sawNullable ? null : undefined;
  };
  return walk(schema, false);
};

// The schema that judges what the form holds, under the wrappers that hand
// their input on untouched. A form's values are z.input, so for
// `z.number().nullable().transform(...)` the question is what the number
// takes, not what the transform makes of it: read at the pipe, the field
// looked required, and clearing it wrote an undefined the schema refuses for
// good. readonly and catch only act on what came out.
//
// A preprocess is left as it is, though the walk below looks through one: its
// function meets the value before any schema does, and one written for text
// (`(s) => s.trim()`) throws on a blank that the schema behind it would take.
const inputSideOf = (s: z.ZodType): z.ZodType => {
  if (isZod(s, "ZodReadonly") || isZod(s, "ZodCatch")) {
    return inputSideOf(s.def.innerType as z.ZodType);
  }
  return isZod(s, "ZodPipe") && !isZod(s.def.in, "ZodTransform")
    ? inputSideOf(s.def.in as z.ZodType)
    : s;
};

// The schema that says which blank a field's is: the input side, and then
// through a preprocess to the schema behind it. A preprocess's function sees
// the value first and usually hands a blank on as it is, so what is behind it
// is the best statement there is of the blank it expects. Either blank is as
// foreign to a function written for text, so reading through adds no failure
// that the fallback did not have.
const blankSideOf = (s: z.ZodType): z.ZodType => {
  const taken = inputSideOf(s);
  return isZod(taken, "ZodPipe") && isZod(taken.def.in, "ZodTransform")
    ? blankSideOf(taken.def.out as z.ZodType)
    : taken;
};

// Whether what comes out of `s` is no longer the blank that went in. Asked
// only of a schema the blank is known to get through.
const replacesBlank = (s: z.ZodType): boolean => {
  if (isZod(s, "ZodReadonly") || isZod(s, "ZodCatch")) {
    return replacesBlank(s.def.innerType as z.ZodType);
  }
  if (isZod(s, "ZodPipe")) {
    return (
      mapsValue(s) ||
      replacesBlank(s.def.in as z.ZodType) ||
      replacesBlank(s.def.out as z.ZodType)
    );
  }
  return isZod(s, "ZodDefault") || isZod(s, "ZodPrefault");
};

// A .transform() or a codec: its function decides what the far side sees.
const mapsValue = (s: z.ZodPipe): boolean =>
  isZod(s, "ZodCodec") || isZod(s.def.out, "ZodTransform");

// Does a blank the input side `takes` survive the rest of the schema? The
// input side alone is not the answer for `.nullable().pipe(z.string().min(1,
// "Required"))`, the "may start blank, must not stay blank" idiom: the null
// reaches the far side as it is and is refused there with a type error, in
// place of the message the author wrote for "". Past a transform, a codec or
// a default the far side sees some other value, which cannot be judged
// without running the user's code, so the input side's answer stands.
const blankGetsThrough = (
  s: z.ZodType,
  takes: (taken: z.ZodType) => boolean,
): boolean => {
  if (isZod(s, "ZodReadonly") || isZod(s, "ZodCatch")) {
    return blankGetsThrough(s.def.innerType as z.ZodType, takes);
  }
  // A preprocess is judged as it stands, as in inputSideOf.
  if (!isZod(s, "ZodPipe") || isZod(s.def.in, "ZodTransform")) {
    return takes(s);
  }
  const from = s.def.in as z.ZodType;
  return (
    blankGetsThrough(from, takes) &&
    (mapsValue(s) ||
      replacesBlank(from) ||
      blankGetsThrough(s.def.out as z.ZodType, takes))
  );
};

// Whether the schema ACCEPTS its own emptyValue as input — the judgment the
// string-shaped bindings need before writing it on a cleared input. An
// optional field takes undefined, a nullable one takes null, and a
// defaulted/prefaulted one takes undefined too (the default fills it at
// parse, so clearing reads as "back to the default"). A bare required field
// does NOT: its emptyValue is undefined only as the library-wide fallback,
// and writing that would trade a visible "" the schema can at least judge
// for a hole it rejects — which is why text and select bindings keep "" for
// non-clearable fields. A pipe is followed to its far side
// (blankGetsThrough), so one that refuses the blank there is not clearable.
//
// The blank asked about is the one emptyValueForSchema states, null or
// undefined, and not "some blank": `.nullable().pipe(z.string().optional())`
// takes a blank on both sides and still refuses the null that clearing
// writes, since its far side only takes undefined.
export const isClearableSchema = (schema: z.ZodType): boolean =>
  acceptsBlank(schema, emptyValueForSchema(schema));

// Does the schema accept this blank as input, all the way along.
const acceptsBlank = (schema: z.ZodType, blank: null | undefined): boolean =>
  blankGetsThrough(schema, (taken) =>
    blank === null ? takesNull(taken) : takesUndefined(taken),
  );

// optional, defaulted or prefaulted, looked for through a nullable wrapper
// (.nullable().optional() and .optional().nullable() both take undefined).
const takesUndefined = (taken: z.ZodType): boolean =>
  isZod(taken, "ZodOptional") ||
  isZod(taken, "ZodDefault") ||
  isZod(taken, "ZodPrefault") ||
  (isZod(taken, "ZodNullable") &&
    acceptsBlank(taken.unwrap() as z.ZodType, undefined));

// nullable, looked for through the wrappers that only act on undefined: an
// optional or a default around a nullable hands a null on to it.
const takesNull = (taken: z.ZodType): boolean =>
  isZod(taken, "ZodNullable") ||
  (isZod(taken, "ZodOptional") &&
    acceptsBlank(taken.unwrap() as z.ZodType, null)) ||
  ((isZod(taken, "ZodDefault") || isZod(taken, "ZodPrefault")) &&
    acceptsBlank(taken.def.innerType as z.ZodType, null));

// One unwrap step for the lax structural walk below: wrappers that are
// transparent to a path (optional/nullable/default/readonly/catch/pipe/...)
// yield their inner schema; anything else returns null and is judged as-is.
const unwrapForWalk = (s: z.ZodType): z.ZodType | null => {
  if (isZod(s, "ZodOptional") || isZod(s, "ZodNullable")) {
    return s.unwrap() as z.ZodType;
  }
  if (
    isZod(s, "ZodDefault") ||
    isZod(s, "ZodPrefault") ||
    isZod(s, "ZodCatch") ||
    isZod(s, "ZodReadonly") ||
    isZod(s, "ZodNonOptional")
  ) {
    return s.def.innerType as z.ZodType;
  }
  // Form values are z.input, so a pipe is traversed through its input side.
  // A preprocess pipe's input side is a transform with no children, so its
  // output side is the only place the keys live.
  if (isZod(s, "ZodPipe")) {
    const input = s.def.in as z.ZodType;
    return isZod(input, "ZodTransform") ? (s.def.out as z.ZodType) : input;
  }
  // A lazy schema's children live behind its getter. The budgeted walks
  // cannot loop on a recursive schema; the path-bounded ones stop at the
  // path's end. The getter is NOT called here: the recursive idiom
  // `z.lazy(() => z.object(...))` builds a fresh schema per call, and
  // useField compares the node this walk lands on by reference inside its
  // store selector, so a fresh node per run re-rendered without end
  // ("Maximum update depth exceeded" at mount). zod caches the getter's
  // first result on `_zod.innerType` (classic `unwrap()` does not).
  if (isZod(s, "ZodLazy")) return s._zod.innerType as z.ZodType;
  return null;
};

// Leaves that provably have no children: remaining path segments under one of
// these cannot exist in the schema.
const isLeafSchema = (s: z.ZodType): boolean =>
  isZod(s, "ZodString") ||
  isZod(s, "ZodNumber") ||
  isZod(s, "ZodBoolean") ||
  isZod(s, "ZodBigInt") ||
  isZod(s, "ZodDate") ||
  isZod(s, "ZodEnum") ||
  isZod(s, "ZodLiteral") ||
  isZod(s, "ZodNull") ||
  isZod(s, "ZodUndefined") ||
  isZod(s, "ZodVoid") ||
  isZod(s, "ZodNaN") ||
  isZod(s, "ZodSymbol") ||
  isZod(s, "ZodNever") ||
  isZod(s, "ZodFile") ||
  isZod(s, "ZodTemplateLiteral");

// Every unwrap and every consumed segment costs one step — generous for any
// real path, but it bounds pathological wrapper towers.
const SCHEMA_WALK_BUDGET = 64;

// Lax structural check: can `path` possibly exist under `schema`? Used to
// warn when validateField targets a path the schema cannot contain (which
// would otherwise silently validate as always-valid). Deliberately biased
// toward "yes": objects answer from their shape (a catchall/loose object
// accepts any key), arrays accept any numeric index into their element, and
// everything too dynamic to judge — records, maps, tuples, unions,
// intersections, lazies, any/unknown, unrecognized nodes — answers true so
// the warning can never be a false positive. Only a provable miss (a key
// absent from a closed object shape, a string segment into an array, or
// segments remaining under a scalar leaf) answers false.
export const schemaHasPath = (schema: z.ZodType, path: string): boolean => {
  const walk = (
    s: z.ZodType,
    segments: readonly PathSegment[],
    budget: number,
  ): boolean => {
    if (budget <= 0) return true;
    const inner = unwrapForWalk(s);
    if (inner !== null) return walk(inner, segments, budget - 1);
    const [head, ...rest] = segments;
    if (head === undefined) return true;
    if (isZod(s, "ZodObject")) {
      const shape: Readonly<Record<string, z.ZodType | undefined>> = s.shape;
      // Own-key read: a bare index would walk the prototype chain, so
      // "constructor" would resolve to Object's constructor and read as a
      // declared key of the shape.
      const child = Object.hasOwn(shape, String(head))
        ? shape[String(head)]
        : undefined;
      if (child !== undefined) return walk(child, rest, budget - 1);
      // A loose/catchall object accepts keys beyond the shape (a ZodNever
      // catchall — strictObject — rejects them like a closed shape does).
      const catchall = s.def.catchall;
      return catchall !== undefined && !isZod(catchall, "ZodNever");
    }
    if (isZod(s, "ZodArray")) {
      return typeof head === "number"
        ? walk(s.element as z.ZodType, rest, budget - 1)
        : false;
    }
    return !isLeafSchema(s);
  };
  return walk(schema, parsePath(path), SCHEMA_WALK_BUDGET);
};

// Can the schema legitimately hold values of DIFFERENT JSON kinds at
// `path`? persistForm's shape guard compares a stored draft against the
// initial values kind by kind and reads a mismatch as a schema change. A
// coerced scalar (z.coerce.number() behind a "" initial, 42 stored), a
// pipe, a union whose variants shape the key differently, and anything
// too dynamic to judge (any, unknown, lazy, catch) all make a mismatch
// legitimate. Biased toward "yes" like schemaHasPath: only a path that
// walks through closed objects, arrays, tuples and records to a plain leaf
// answers false, so the guard can refuse a draft only where the schema
// provably has one shape.
export const schemaAllowsKindChangeAt = (
  schema: z.ZodType,
  path: string,
): boolean => {
  const flexible = (s: z.ZodType): boolean =>
    isZod(s, "ZodUnion") ||
    isZod(s, "ZodDiscriminatedUnion") ||
    isZod(s, "ZodPipe") ||
    isZod(s, "ZodAny") ||
    isZod(s, "ZodUnknown") ||
    isZod(s, "ZodLazy") ||
    isZod(s, "ZodCatch") ||
    (s.def as Readonly<{ coerce?: boolean }>).coerce === true;
  // Optional/nullable/default/readonly/nonoptional are transparent to the
  // kind question; a pipe or catch is itself an answer, so it stays.
  const strip = (s: z.ZodType): z.ZodType => {
    if (isZod(s, "ZodOptional") || isZod(s, "ZodNullable")) {
      return strip(s.unwrap() as z.ZodType);
    }
    if (
      isZod(s, "ZodDefault") ||
      isZod(s, "ZodPrefault") ||
      isZod(s, "ZodReadonly") ||
      isZod(s, "ZodNonOptional")
    ) {
      return strip(s.def.innerType as z.ZodType);
    }
    return s;
  };
  const walk = (
    s: z.ZodType,
    segments: readonly PathSegment[],
    budget: number,
  ): boolean => {
    if (budget <= 0) return true;
    const node = strip(s);
    if (flexible(node)) return true;
    const [head, ...rest] = segments;
    if (head === undefined) return false;
    if (isZod(node, "ZodObject")) {
      const shape: Readonly<Record<string, z.ZodType | undefined>> =
        node.shape;
      const child = Object.hasOwn(shape, String(head))
        ? shape[String(head)]
        : undefined;
      return child === undefined ? true : walk(child, rest, budget - 1);
    }
    if (isZod(node, "ZodArray")) {
      return typeof head === "number"
        ? walk(node.element as z.ZodType, rest, budget - 1)
        : true;
    }
    if (isZod(node, "ZodTuple") && typeof head === "number") {
      const item = node.def.items[head] as z.ZodType | undefined;
      return item === undefined ? true : walk(item, rest, budget - 1);
    }
    if (isZod(node, "ZodRecord")) {
      return walk(node.valueType as z.ZodType, rest, budget - 1);
    }
    // A container kind the walk does not model: it cannot judge.
    return true;
  };
  return walk(schema, parsePath(path), SCHEMA_WALK_BUDGET);
};

const hasChecks = (s: z.ZodType): boolean => {
  const checks = (s.def as Readonly<{ checks?: readonly unknown[] }>).checks;
  return checks !== undefined && checks.length > 0;
};

// Walk the schema along a dot path so field-level validation can parse just
// that field instead of the whole form. Returns null (meaning: fall back to a
// full-form parse) unless every *traversed* level is a ZodObject or
// ZodArray with no checks, bare or under check-free wrappers
// (containerUnder) — a refinement on a traversed level could target
// this field's path, so extraction would miss or fail to clear its errors.
// Everything else (pipe/catch/union/record/...) also bails: its outcome or its
// error keying differs from a direct parse of the inner value. The leaf itself
// may carry any checks — they belong to the field.
// The subschema at `path` for INTROSPECTION (useField's emptyValue and
// clearable): what blank does the schema accept here, and may a cleared
// control write it. Unlike fieldSchemaAtPath (validateField's fast path,
// which must refuse anything a scoped parse could get wrong), this walk
// looks THROUGH wrappers at container levels (an optional profile object
// still has a profile.name) and INTO discriminated unions and unions (a
// variant's field is read from the first member that declares the key;
// members rarely disagree on a shared key's wrapper, and the heuristic
// fallback is what a miss costs). The last segment's own wrapper is kept:
// it is exactly what the two introspection helpers read.
// Does this union option claim the discriminant value the live object
// holds? Read from the option's own shape (a literal or an enum at the
// discriminator key), so no zod internals are relied on.
const optionClaims = (
  option: z.ZodType,
  discriminator: string,
  tag: unknown,
): boolean => {
  const strip = (s: z.ZodType): z.ZodType => {
    const inner = unwrapForWalk(s);
    return inner === null ? s : strip(inner);
  };
  const node = strip(option);
  if (!isZod(node, "ZodObject")) return false;
  const shape: Readonly<Record<string, z.ZodType | undefined>> = node.shape;
  const at = Object.hasOwn(shape, discriminator)
    ? shape[discriminator]
    : undefined;
  if (at === undefined) return false;
  const leaf = strip(at);
  if (isZod(leaf, "ZodLiteral")) {
    return (leaf.def.values as readonly unknown[]).includes(tag);
  }
  if (isZod(leaf, "ZodEnum")) {
    return Object.values(leaf.def.entries as Record<string, unknown>).includes(
      tag,
    );
  }
  return false;
};

// `values`, when given, resolves a discriminated union against the variant
// the live value holds: a key SHARED by several variants (amount on a card
// and on a cash variant, nullable on one of them) used to read the first
// variant's wrapper whatever was active, so clearing the field on the
// other variant wrote the wrong empty. Without values (or when no variant
// claims the live tag) the first declaring member still answers.
export const fieldSchemaForIntrospection = (
  schema: z.ZodType,
  path: string,
  values?: unknown,
): z.ZodType | null => {
  const childOf = (
    s: z.ZodType,
    segment: PathSegment,
    holder: unknown,
  ): z.ZodType | null => {
    const inner = unwrapForWalk(s);
    if (inner !== null) return childOf(inner, segment, holder);
    // An object's keys are strings whatever they spell: parsePath reads
    // "2025" as a number, and looking only a string segment up here made a
    // digit key no key at all (no emptyValue, no clearable, and below in
    // containerKindAt an array created where the schema states a record).
    if (isZod(s, "ZodObject")) {
      const shape: Readonly<Record<string, z.ZodType | undefined>> = s.shape;
      const key = String(segment);
      return Object.hasOwn(shape, key) ? (shape[key] ?? null) : null;
    }
    if (isZod(s, "ZodArray") && typeof segment === "number") {
      return s.element as z.ZodType;
    }
    if (isZod(s, "ZodTuple") && typeof segment === "number") {
      return (s.def.items[segment] as z.ZodType | undefined) ?? null;
    }
    // Every record key shares one value schema, and the walk reads keys
    // as strings, so a numeric segment is a key here too (z.record(
    // z.number(), ...) parses "5" as a key at runtime).
    if (isZod(s, "ZodRecord")) {
      return s.valueType as z.ZodType;
    }
    // An intersection's keys live on either side; the left side answers
    // first, the way zod merges them.
    if (isZod(s, "ZodIntersection")) {
      return (
        childOf(s.def.left as z.ZodType, segment, holder) ??
        childOf(s.def.right as z.ZodType, segment, holder)
      );
    }
    if (isZod(s, "ZodDiscriminatedUnion") || isZod(s, "ZodUnion")) {
      const options = s.def.options as readonly z.ZodType[];
      const discriminator =
        isZod(s, "ZodDiscriminatedUnion") ? s.def.discriminator : null;
      const tag =
        discriminator !== null && typeof holder === "object" && holder !== null
          ? (holder as Record<string, unknown>)[discriminator]
          : undefined;
      const live =
        discriminator === null || tag === undefined
          ? undefined
          : options.find((option) => optionClaims(option, discriminator, tag));
      const candidates = live === undefined ? options : [live];
      return candidates.reduce<z.ZodType | null>(
        (found, option) => found ?? childOf(option, segment, holder),
        null,
      );
    }
    return null;
  };
  const segments = parsePath(path);
  return segments.reduce<Readonly<{ s: z.ZodType | null; prefix: string }>>(
    (acc, segment) =>
      acc.s === null
        ? acc
        : {
            s: childOf(
              acc.s,
              segment,
              values === undefined ? undefined : getAtPath(values, acc.prefix),
            ),
            prefix:
              acc.prefix === ""
                ? String(segment)
                : `${acc.prefix}.${String(segment)}`,
          },
    { s: schema, prefix: "" },
  ).s;
};

// Does the schema accept undefined at this field: optional, defaulted or
// prefaulted, looked for through a nullable wrapper (.nullable().optional()
// and .optional().nullable() both take it). persistForm's gap fill asks
// this rather than isClearableSchema: a nullable-but-required key does not
// accept the hole JSON leaves behind, so an absent one must be filled.
// Through a transform like the two above: a cleared `.optional().transform()`
// holds undefined, which JSON drops, and filling that gap would bring back
// what the user had cleared. An `.optional().pipe()` whose far side refuses
// undefined is a required field, and is filled like one.
export const schemaAcceptsUndefined = (schema: z.ZodType): boolean =>
  acceptsBlank(schema, undefined);

// Whether a gap fill may walk the keys of the value at `path`: false only
// where the schema PROVABLY shapes the keys some other way. A union's keys
// belong to whichever variant a value holds, a record's, map's or set's
// keys are data, an array's or tuple's slots are rows, a scalar leaf
// has no keys, and a free-form slot (any, unknown, custom) declares no
// keys for the fill to restore, so a key the draft dropped there stays
// dropped. Everything else answers true: a plain object, an
// intersection of objects, a lazy or preprocessed object, and a path the
// walk cannot place, the same safer-guess bias the fill applies to a key
// it cannot place. (An earlier spelling asked "is this a ZodObject" and
// stopped filling under lazy, intersection and preprocess roots; the one
// after it let the fill through any/unknown/custom.)
export const isObjectSchemaAt = (schema: z.ZodType, path: string): boolean => {
  const sub = fieldSchemaForIntrospection(schema, path);
  if (sub === null) return true;
  const strip = (s: z.ZodType): z.ZodType => {
    const inner = unwrapForWalk(s);
    return inner === null ? s : strip(inner);
  };
  const node = strip(sub);
  return !(
    isZod(node, "ZodUnion") ||
    isZod(node, "ZodDiscriminatedUnion") ||
    isZod(node, "ZodRecord") ||
    isZod(node, "ZodMap") ||
    isZod(node, "ZodSet") ||
    isZod(node, "ZodArray") ||
    isZod(node, "ZodTuple") ||
    isZod(node, "ZodAny") ||
    isZod(node, "ZodUnknown") ||
    isZod(node, "ZodCustom") ||
    isLeafSchema(node)
  );
};

// setAtPath's absent-slot resolver, from the schema: the container the
// schema declares at `prefix` (wrappers looked through, like the
// introspection walk above), or null where it declares a leaf, a union,
// or nothing, which leaves setAtPath on its segment-type rule. A write of
// "lookup.0" into an absent optional z.record used to create an array
// here, which the record schema then rejected ("expected record,
// received array"); the schema knew the answer all along.
//
// This walk is NOT fieldSchemaForIntrospection's: that one reads a union's
// key from the first member that declares it, which is the right guess for
// emptyValue/clearable (members rarely disagree on a shared key's wrapper)
// and the wrong one here, where two variants can declare the same key as
// an object and as an array (a reviewer's reproduction: `details` as
// `z.object` in one variant and `z.array` in another made every write
// create the first variant's record, and the array variant then failed
// validation). A union anywhere on the path, or at its end, means the
// schema has no single answer, so the segment-type rule decides, which is
// also what the typed-paths guide says.
export const containerKindAt =
  (schema: z.ZodType): ContainerKindAt =>
  (prefix: string): ContainerKind | null => {
    const unwrapAll = (s: z.ZodType): z.ZodType => {
      const inner = unwrapForWalk(s);
      return inner === null ? s : unwrapAll(inner);
    };
    const step = (s: z.ZodType, segment: PathSegment): z.ZodType | null => {
      const inner = unwrapAll(s);
      // A digit key is a key: see fieldSchemaForIntrospection.
      if (isZod(inner, "ZodObject")) {
        const shape: Readonly<Record<string, z.ZodType | undefined>> = inner.shape;
        const key = String(segment);
        return Object.hasOwn(shape, key) ? (shape[key] ?? null) : null;
      }
      if (isZod(inner, "ZodArray") && typeof segment === "number") {
        return inner.element as z.ZodType;
      }
      if (isZod(inner, "ZodTuple") && typeof segment === "number") {
        return (inner.def.items[segment] as z.ZodType | undefined) ?? null;
      }
      if (isZod(inner, "ZodRecord")) {
        return inner.valueType as z.ZodType;
      }
      return null;
    };
    const sub = parsePath(prefix).reduce<z.ZodType | null>(
      (current, segment) => (current === null ? null : step(current, segment)),
      schema,
    );
    if (sub === null) return null;
    const inner = unwrapAll(sub);
    if (isZod(inner, "ZodArray") || isZod(inner, "ZodTuple")) {
      return "array";
    }
    if (isZod(inner, "ZodObject") || isZod(inner, "ZodRecord")) {
      return "record";
    }
    return null;
  };

// The object or array a path steps into, under the wrappers that only decide
// what an ABSENT container means (optional, nullable, default, prefault) or
// only act on what came out (readonly). A field is parsed alone only when its
// slot exists (slotAtPath), so by then the container is really there and the
// wrapper has nothing left to say. Stopping at the wrapper sent every field
// of an optional section to the full parse, which ran the async rules of its
// siblings. Null when any layer carries a check, which could target the path,
// or is anything else (catch and pipe change the outcome, unions the shape).
const containerUnder = (
  s: z.ZodType,
): z.ZodObject | z.ZodArray | null => {
  if (hasChecks(s)) return null;
  if (isZod(s, "ZodObject") || isZod(s, "ZodArray")) return s;
  if (isZod(s, "ZodOptional") || isZod(s, "ZodNullable")) {
    return containerUnder(s.unwrap() as z.ZodType);
  }
  return isZod(s, "ZodDefault") ||
    isZod(s, "ZodPrefault") ||
    isZod(s, "ZodReadonly")
    ? containerUnder(s.def.innerType as z.ZodType)
    : null;
};

export const fieldSchemaAtPath = (
  schema: z.ZodType,
  path: string,
): z.ZodType | null =>
  parsePath(path).reduce<z.ZodType | null>((level, segment: PathSegment) => {
    const current = level === null ? null : containerUnder(level);
    if (isZod(current, "ZodObject") && typeof segment === "string") {
      const shape: Readonly<Record<string, z.ZodType | undefined>> =
        current.shape;
      // Own-key read, like every other walk in the library: a bare index
      // resolves "constructor"/"__proto__" through the prototype chain to
      // a non-schema value, which then CRASHES the reduce (def.checks on a
      // function; safeParse on Object.prototype) — and the subschema cache
      // would keep the poisoned entry. Runtime-built paths (server error
      // fields mapped onto validateField) are the realistic entry point.
      return Object.hasOwn(shape, segment) ? (shape[segment] ?? null) : null;
    }
    if (isZod(current, "ZodArray") && typeof segment === "number") {
      return current.element as z.ZodType;
    }
    return null;
  }, schema);
