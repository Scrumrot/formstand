import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  familyPin,
  hasVariantFieldUsage,
  unionBindingRequests,
} from "../src/codegen";
import { fromZod } from "../src/fromZod";
import type { FieldSpec } from "../src/ir";
import { freshTmpDir } from "./helpers";
import {
  ALL_KITS,
  type ReviewCase,
  emitModule,
  emitSingle,
  kitDiagnostics,
} from "./review-2026-12.helpers";
import {
  rowKindConflictSchema,
  variantArrayOnlySchema,
  variantCommonDottedSchema,
  variantKindConflictSchema,
  variantKindConflictThreeSchema,
  variantNestedDegradedSchema,
  variantObjectOnlySchema,
  variantTupleOnlySchema,
} from "./fixtures/review202612Schemas";

// December 2026 review, discriminated unions: variants whose only content
// is a container, a variant-only array with no top-level array beside it,
// and one field name holding different kinds of value from variant to
// variant.

const variantObjectOnly: ReviewCase = {
  schemaName: "variantObjectOnlySchema",
  schema: variantObjectOnlySchema,
};
const variantTupleOnly: ReviewCase = {
  schemaName: "variantTupleOnlySchema",
  schema: variantTupleOnlySchema,
};
const variantArrayOnly: ReviewCase = {
  schemaName: "variantArrayOnlySchema",
  schema: variantArrayOnlySchema,
};
const variantArrayOnlyLive: ReviewCase = {
  ...variantArrayOnly,
  extra: { live: true },
  tag: "Live",
};
const kindConflict: ReviewCase = {
  schemaName: "variantKindConflictSchema",
  schema: variantKindConflictSchema,
};
const kindConflictThree: ReviewCase = {
  schemaName: "variantKindConflictThreeSchema",
  schema: variantKindConflictThreeSchema,
};

const rowKindConflict: ReviewCase = {
  schemaName: "rowKindConflictSchema",
  schema: rowKindConflictSchema,
};
const commonDotted: ReviewCase = {
  schemaName: "variantCommonDottedSchema",
  schema: variantCommonDottedSchema,
};
const nestedDegraded: ReviewCase = {
  schemaName: "variantNestedDegradedSchema",
  schema: variantNestedDegradedSchema,
};

const unionOf = (schema: unknown, key: string) => {
  const ir = fromZod(schema);
  const spec =
    ir.kind === "object"
      ? ir.fields.find((field) => field.name === key)?.spec
      : undefined;
  if (spec?.kind !== "union") throw new Error(`expected a union at ${key}`);
  return spec;
};

describe.each(ALL_KITS)("union outputs compile (%s)", (kit) => {
  const dir = freshTmpDir(`review-2026-12-unions-${kit}`);
  const cases = [
    variantObjectOnly,
    variantTupleOnly,
    variantArrayOnly,
    variantArrayOnlyLive,
    kindConflict,
    kindConflictThree,
    rowKindConflict,
    commonDotted,
    nestedDegraded,
  ].map((testCase) => ({
    single: emitSingle(kit, testCase, dir),
    mod: emitModule(kit, testCase, dir),
  }));
  const [
    objectOnly,
    ,
    arrayOnly,
    arrayOnlyLive,
    conflict,
    conflictThree,
    rowConflict,
    dotted,
  ] = cases;

  // D1. A variant holding only a nested object (or only a tuple) emitted
  //   const shapeSizeW = useVariantField(form, "shape", "size.w");
  // with no import of useVariantField, and the module layout's section
  // imported a variant hook its hooks.ts did not export: the gate asked "is
  // some variant-only field a scalar", and these fields are containers that
  // flatten to scalar leaves.
  //
  // D2. A schema whose only array sat inside a variant emitted the array
  // editor's kit elements unimported: mui <Typography>, chakra <Heading>
  // and <Text>, mantine <Title> and <Text>, and under --live <Button> in
  // all five kits (the submit button, which also imports it, is gone).
  //
  // D3. `value: z.string()` in one variant and `value: z.number()` in
  // another emitted one binding typed string | number and spread it into a
  // text builder (TS2345); with a third variant lacking `value` the kits
  // also read a `settingValueNumberProps` const nobody declared, and the
  // module layout used `numberInputProps` unimported.
  //
  // Found on the way: a degraded leaf one object down inside a variant
  // ("size.meta") was pinned with `as unknown as UseFieldReturn<...>` while
  // the plain kit's import gate looked at a variant's direct fields only,
  // so the type was named and never imported (TS2304).
  it("typechecks in both layouts", () => {
    expect(
      kitDiagnostics(
        kit,
        cases.flatMap((out) => [out.single.file, ...out.mod.written]),
        dir,
      ),
    ).toEqual([]);
  });

  it("imports the variant hook for a container-only variant", () => {
    expect(objectOnly?.single.code).toContain("  useVariantField,");
    expect(objectOnly?.single.code).toContain(
      'useVariantField(form, "shape", "size.w")',
    );
    expect(objectOnly?.mod.content("hooks.ts")).toContain(
      "  useVariantObjectOnlyVariantField,",
    );
  });

  it("renders the variant array's editor with and without --live", () => {
    [arrayOnly, arrayOnlyLive].forEach((out) => {
      expect(out?.single.code).toContain("useVariantFieldArray(form, `pay`, `tags`)");
    });
  });

  it("binds a conflicted name once per kind, each control on its own binding", () => {
    // Two variants: `value` is a key every variant declares, so both
    // bindings use the plain field hook, and each renders inside its own
    // variant block instead of once above them.
    const two = conflict?.single.code ?? "";
    expect(two).toContain(
      `const settingValueText = useField(form, "setting.value")${familyPin("text")};`,
    );
    expect(two).toContain(
      `const settingValueNumber = useField(form, "setting.value")${familyPin("number")};`,
    );
    expect(two).toContain(
      '// "value" is a different kind of value from variant to variant (text, number): one binding per kind, each pinned to its own type.',
    );
    // Three variants: one lacks `value`, so it is variant-only.
    const three = conflictThree?.single.code ?? "";
    expect(three).toContain(
      `const settingValueText = useVariantField(form, "setting", "value")${familyPin("text")};`,
    );
    expect(three).toContain(
      `const settingValueNumber = useVariantField(form, "setting", "value")${familyPin("number")};`,
    );
    const section = conflictThree?.mod.content("sections/SettingSection.tsx") ?? "";
    expect(section).toContain(
      `const valueText = useVariantKindConflictThreeVariantField("setting", "value")${familyPin("text")};`,
    );
    expect(section).toContain(
      `const valueNumber = useVariantKindConflictThreeVariantField("setting", "value")${familyPin("number")};`,
    );
    expect(section).toContain(`import type { UseFieldReturn } from "formstand";`);
  });

  // The same name conflict inside array rows goes through the row union's
  // own component (single file) and the Row's hoisted bindings (module
  // layout); both used to carry the one string | number | boolean | Date
  // binding into whichever builder the first variant chose.
  it("pins every value family of a conflicted name inside array rows", () => {
    const single = rowConflict?.single.code ?? "";
    const rows = rowConflict?.mod.content("sections/RulesSection.tsx") ?? "";
    (["text", "number", "boolean", "date"] as const).forEach((family) => {
      expect(single).toContain(
        `useVariantField(form, \`rules.\${p0}.setting\`, "value")${familyPin(family)};`,
      );
      expect(rows).toContain(
        `useRowKindConflictVariantField(\`rules.\${index}.setting\`, "value")${familyPin(family)};`,
      );
    });
  });

  // A dotted key is one property, not a path. The single-file layout bound
  // a key every variant shares as
  //   const payAB = useField(form, "pay.a.b");
  // which reads pay -> a -> b; it now leaves the TODO the module layout
  // (and a variant-only dotted key in either layout) always left.
  it("leaves a dotted key every variant shares to the reader", () => {
    const todo =
      '{/* TODO: nested dotted-key "pay.a.b" inside a union variant, extract it by hand */}';
    expect(dotted?.single.code).toContain(todo);
    expect(dotted?.single.code).not.toContain('"pay.a.b")');
    expect(dotted?.mod.content("sections/PaySection.tsx")).toContain(todo);
  });
});

describe("the variant-hook gate follows the binding collector", () => {
  const usage = (schema: unknown): boolean =>
    hasVariantFieldUsage(fromZod(schema), 9);

  it("counts a container-only variant, and nothing a variant cannot bind", () => {
    expect(usage(variantObjectOnlySchema)).toBe(true);
    expect(usage(variantTupleOnlySchema)).toBe(true);
    // An array binds through the variant ARRAY hook; its rows' leaves are
    // counted by variantArraysBindLeaves.
    expect(usage(variantArrayOnlySchema)).toBe(false);
    // Every key common: nothing is variant-only.
    expect(
      usage(
        z.object({
          u: z.discriminatedUnion("k", [
            z.object({ k: z.literal("a"), x: z.string() }),
            z.object({ k: z.literal("b"), x: z.string() }),
          ]),
        }),
      ),
    ).toBe(false);
  });
});

describe("unionBindingRequests", () => {
  const specs = (requests: readonly Readonly<{ spec: FieldSpec }>[]) =>
    requests.map((request) => request.spec.kind);

  it("plans one unpinned binding per name while the variants agree", () => {
    const union = unionOf(
      z.object({
        pay: z.discriminatedUnion("method", [
          z.object({ method: z.literal("card"), number: z.string(), note: z.string() }),
          z.object({ method: z.literal("cash"), note: z.string() }),
          z.object({ method: z.literal("wire"), number: z.string(), note: z.string() }),
        ]),
      }),
      "pay",
    );
    const requests = unionBindingRequests(union, 1, 9);
    expect(requests.map((request) => request.name)).toEqual(["number", "note"]);
    expect(requests.map((request) => request.hook)).toEqual(["variant", "field"]);
    expect(requests.map((request) => request.shared)).toEqual([false, true]);
    requests.forEach((request) => {
      expect(request.pin).toBe("");
      expect(request.varSuffix).toBe("");
      expect(request.note).toBeUndefined();
    });
  });

  it("splits a name by value family, in declaration order, with one note", () => {
    const requests = unionBindingRequests(
      unionOf(variantKindConflictThreeSchema, "setting"),
      1,
      9,
    );
    expect(specs(requests)).toEqual(["string", "number"]);
    expect(requests.map((request) => request.varSuffix)).toEqual(["Text", "Number"]);
    expect(requests.map((request) => request.pin)).toEqual([
      familyPin("text"),
      familyPin("number"),
    ]);
    expect(requests.map((request) => request.note === undefined)).toEqual([
      false,
      true,
    ]);
    expect(requests.every((request) => !request.shared)).toBe(true);
  });

  // A string in one variant and an enum in another are one family (every
  // select is bound as a string), so they still share one binding, as they
  // always did; the request lists both specs so each control's builder is
  // imported.
  it("keeps a string and an enum of one name on one binding", () => {
    const requests = unionBindingRequests(
      unionOf(
        z.object({
          u: z.discriminatedUnion("k", [
            z.object({ k: z.literal("a"), v: z.enum(["x", "y"]) }),
            z.object({ k: z.literal("b"), v: z.string() }),
            z.object({ k: z.literal("c") }),
          ]),
        }),
        "u",
      ),
      1,
      9,
    );
    expect(requests).toHaveLength(1);
    expect(requests[0]?.pin).toBe("");
    expect(specs(requests[0]?.specs.map((spec) => ({ spec })) ?? [])).toEqual([
      "enum",
      "string",
    ]);
  });
});
