import { z } from "zod";

// The schemas behind the December 2026 review of the generator
// (tests/review-2026-12.*.test.ts). Each one is the smallest input that made
// the generator emit a file that did not compile, or seed a value the schema
// rejects. They live in one module because every case needs a real source
// file for the generated import to resolve during typecheck, and one module
// keeps the per-kit programs small.

// A. The only leaf carries the textarea override (set by the test), so no
// plain string sibling pulls in the shared field imports.
export const textareaOnlySchema = z.object({ bio: z.string() });

// B1. Row fields and variant fields named after bindings strict mode
// refuses to declare.
export const restrictedNamesSchema = z.object({
  calls: z.array(
    z.object({ name: z.string(), arguments: z.string(), eval: z.string() }),
  ),
});

export const restrictedVariantSchema = z.object({
  call: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("fn"),
      arguments: z.string(),
      eval: z.string(),
    }),
    z.object({ kind: z.literal("none") }),
  ]),
});

// B1. Field names equal to globals and to the locals the emitted components
// declare or read: as row fields (a table row and a card row), as variant
// fields, and as the keys of top-level containers.
const awkwardNames = {
  undefined: z.string(),
  NaN: z.string(),
  Infinity: z.string(),
  Array: z.string(),
  Object: z.string(),
  String: z.string(),
  Number: z.number(),
  Boolean: z.boolean(),
  Date: z.string(),
  Promise: z.string(),
  React: z.string(),
  form: z.string(),
  index: z.number(),
  row: z.string(),
  rows: z.string(),
  field: z.string(),
  label: z.string(),
  props: z.string(),
  key: z.string(),
  children: z.string(),
  data: z.string(),
  event: z.string(),
  values: z.string(),
  console: z.string(),
  z: z.string(),
  schema: z.string(),
  initialValues: z.string(),
  isSubmitting: z.boolean(),
  onRemove: z.string(),
  p0: z.string(),
  dirty: z.boolean(),
  valid: z.boolean(),
  heading: z.string(),
  error: z.string(),
  item: z.string(),
  value: z.string(),
  globalThis: z.string(),
  async: z.string(),
  of: z.string(),
  type: z.string(),
  as: z.string(),
  get: z.string(),
  set: z.string(),
  require: z.string(),
  module: z.string(),
  exports: z.string(),
  string: z.string(),
  number: z.number(),
  object: z.string(),
  symbol: z.string(),
  any: z.string(),
  never: z.string(),
  unknown: z.string(),
};

export const globalNamesSchema = z.object({
  // Flat rows: rendered as a table.
  flat: z.array(z.object(awkwardNames)),
  // The nested list keeps these rows on the card layout.
  cards: z.array(z.object({ ...awkwardNames, more: z.array(z.string()) })),
  pick: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("a"), ...awkwardNames }),
    z.object({ kind: z.literal("b") }),
  ]),
});

// B1. Optional unions and arrays whose own keys are the locals the form
// component declares.
export const localNamedContainersSchema = z.object({
  form: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("a"), x: z.string() }),
      z.object({ kind: z.literal("b") }),
    ])
    .optional(),
  isSubmitting: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("a"), x: z.string() }),
      z.object({ kind: z.literal("b") }),
    ])
    .nullable(),
  props: z.array(z.string()),
  index: z.array(z.object({ form: z.string(), more: z.array(z.string()) })),
});

// B2. Keys with no ASCII letter or digit at all.
export const unicodeArraySchema = z.object({ 名前: z.array(z.string()) });

export const unicodeTwoArraysSchema = z.object({
  名前: z.array(z.string()),
  住所: z.array(z.object({ 市: z.string(), 県: z.string() })),
});

export const unicodeDiscriminantSchema = z.object({
  pay: z.discriminatedUnion("種類", [
    z.object({ 種類: z.literal("card"), 番号: z.string() }),
    z.object({ 種類: z.literal("cash") }),
  ]),
});

// B2. Keys made only of punctuation or emoji: no word survives the split, so
// every derived identifier and file name needs a fallback.
export const symbolKeysSchema = z.object({
  "!!!": z.array(z.string()),
  "???": z.array(z.object({ "@@": z.string(), "##": z.string() })),
  "\u{1F600}": z.string(),
  "---": z.object({ "+++": z.string() }),
  "%%%": z.discriminatedUnion("$$", [
    z.object({ $$: z.literal("a"), "^^": z.string() }),
    z.object({ $$: z.literal("b") }),
  ]),
});

// B3. An optional union whose key is a reserved word.
export const optionalDefaultUnionSchema = z.object({
  default: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("a"), x: z.string() }),
      z.object({ kind: z.literal("b"), y: z.number() }),
    ])
    .optional(),
});

// B4. The schema's export name equals the local the component declares.
export const form = z.object({ name: z.string(), tags: z.array(z.string()) });

// B5. Two unions whose keys camel-case to the same stem.
export const collidingUnionsSchema = z.object({
  a_b: z.discriminatedUnion("k", [
    z.object({ k: z.literal("x"), one: z.string() }),
    z.object({ k: z.literal("y") }),
  ]),
  aB: z.discriminatedUnion("k", [
    z.object({ k: z.literal("x"), two: z.string() }),
    z.object({ k: z.literal("y") }),
  ]),
});

// B6. Variant fields named after locals the module section declares itself.
export const sectionLocalsSchema = z.object({
  status: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("a"),
      valid: z.boolean(),
      dirty: z.boolean(),
      heading: z.string(),
    }),
    z.object({ kind: z.literal("b"), y: z.number() }),
  ]),
  // The discriminant itself named after a section local.
  mode: z.discriminatedUnion("valid", [
    z.object({ valid: z.literal("yes"), note: z.string() }),
    z.object({ valid: z.literal("no") }),
  ]),
});

// C1. A defaulted TS enum: z.input is the enum TYPE, so the default's string
// literal is not assignable in a checked initialValues annotation.
export enum Role {
  Admin = "admin",
  User = "user",
}

export const defaultedTsEnumSchema = z.object({
  role: z.enum(Role).default(Role.Admin),
  legacy: z.nativeEnum(Role).default(Role.User),
});

// C2. A TS enum whose member names equal their values: at run time zod holds
// the same entries object as z.enum(["Active", "Pending"]).
export enum Status {
  Active = "Active",
  Pending = "Pending",
}

export const sameNameEnumSchema = z.object({
  status: z.enum(Status),
  fallback: z.enum(Status).default(Status.Active),
});

// D1. A variant whose only non-discriminant field is a container.
export const variantObjectOnlySchema = z.object({
  shape: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("box"),
      size: z.object({ w: z.string(), h: z.string() }),
    }),
    z.object({ kind: z.literal("none") }),
  ]),
});

export const variantTupleOnlySchema = z.object({
  pin: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("set"), at: z.tuple([z.string(), z.string()]) }),
    z.object({ kind: z.literal("unset") }),
  ]),
});

// D2. The only array of the schema sits inside a variant.
export const variantArrayOnlySchema = z.object({
  pay: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("a"), tags: z.array(z.string()) }),
    z.object({ kind: z.literal("b") }),
  ]),
});

// D3. One field name, two kinds, across the variants of one union.
export const variantKindConflictSchema = z.object({
  setting: z.discriminatedUnion("type", [
    z.object({ type: z.literal("text"), value: z.string() }),
    z.object({ type: z.literal("number"), value: z.number() }),
  ]),
});

export const variantKindConflictThreeSchema = z.object({
  setting: z.discriminatedUnion("type", [
    z.object({ type: z.literal("text"), value: z.string() }),
    z.object({ type: z.literal("number"), value: z.number() }),
    z.object({ type: z.literal("none") }),
  ]),
});

// D3 inside array rows: the row union's component (single file) and the
// Row's hoisted bindings (module layout) plan through the same function.
// Booleans and dates join the two kinds above, so every value family that
// has a builder of its own is pinned once.
export const rowKindConflictSchema = z.object({
  rules: z.array(
    z.object({
      name: z.string(),
      setting: z.discriminatedUnion("type", [
        z.object({ type: z.literal("text"), value: z.string() }),
        z.object({ type: z.literal("number"), value: z.number() }),
        z.object({ type: z.literal("flag"), value: z.boolean() }),
        z.object({ type: z.literal("day"), value: z.date() }),
        z.object({ type: z.literal("none") }),
      ]),
    }),
  ),
});

// A dotted key every variant declares is not a path, so it is not bound.
export const variantCommonDottedSchema = z.object({
  pay: z.discriminatedUnion("method", [
    z.object({ method: z.literal("card"), "a.b": z.string(), number: z.string() }),
    z.object({ method: z.literal("cash"), "a.b": z.string() }),
  ]),
});

// A degraded leaf one object down inside a variant: pinned like any other
// degraded binding, so the plain kit must import the pin's type for it.
export const variantNestedDegradedSchema = z.object({
  shape: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("box"),
      size: z.object({ meta: z.record(z.string(), z.string()) }),
    }),
    z.object({ kind: z.literal("dot") }),
  ]),
});

// E1. A tabular row with one degraded column.
export const tableDegradedSchema = z.object({
  rows: z.array(
    z.object({ name: z.string(), meta: z.record(z.string(), z.string()) }),
  ),
});

// E2. The only leaves of the schema are a tuple's, inside an object section.
export const tupleInSectionSchema = z.object({
  geo: z.object({ coords: z.tuple([z.number(), z.number()]) }),
});

// E3. A nullable row item that holds a nested array.
export const nullableRowNestedSchema = z.object({
  groups: z.array(z.object({ tags: z.array(z.string()) }).nullable()),
});

// The same two levels down, with an optional item between the nullable
// ones, so every site that indexes a field out of a row is crossed.
export const nullableRowDeepSchema = z.object({
  groups: z.array(
    z
      .object({
        name: z.string(),
        subs: z.array(
          z
            .object({
              tags: z.array(z.string()),
              cells: z.array(z.object({ label: z.string() }).nullable()),
            })
            .optional(),
        ),
      })
      .nullable(),
  ),
});

// E4. Rows the module layout bound past a narrowed --path-depth.
export const depthObjectRowsSchema = z.object({
  items: z.array(z.object({ name: z.string() })),
});

export const depthScalarRowsSchema = z.object({
  tags: z.array(z.string()),
});

// F. Optional and nullable tuples beside the object and union that already
// start empty.
export const optionalTuplesSchema = z.object({
  coords: z.tuple([z.string().min(1), z.number()]).optional(),
  pair: z.tuple([z.string(), z.string()]).nullable(),
  fixed: z.tuple([z.string(), z.string()]),
});
