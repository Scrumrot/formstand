import { describe, expect, it } from "vitest";
import { rowTypeExpr, variantArraysBindLeaves } from "../src/codegen";
import { fromZod } from "../src/fromZod";
import { freshTmpDir } from "./helpers";
import {
  ALL_KITS,
  type ReviewCase,
  emitModule,
  emitSingle,
  kitDiagnostics,
} from "./review-2026-12.helpers";
import {
  depthObjectRowsSchema,
  depthScalarRowsSchema,
  nullableRowDeepSchema,
  nullableRowNestedSchema,
  optionalTuplesSchema,
  tupleInSectionSchema,
  variantArrayOnlySchema,
  variantObjectOnlySchema,
} from "./fixtures/review202612Schemas";

// December 2026 review, the module layout: a hook a section imported and
// hooks.ts did not export, a nullable row item indexed without narrowing,
// and sections that bound paths past a narrowed --path-depth.

const tupleInSection: ReviewCase = {
  schemaName: "tupleInSectionSchema",
  schema: tupleInSectionSchema,
};
const nullableRowNested: ReviewCase = {
  schemaName: "nullableRowNestedSchema",
  schema: nullableRowNestedSchema,
};
const nullableRowDeep: ReviewCase = {
  schemaName: "nullableRowDeepSchema",
  schema: nullableRowDeepSchema,
};
const objectRowsDepth2: ReviewCase = {
  schemaName: "depthObjectRowsSchema",
  schema: depthObjectRowsSchema,
  extra: { pathDepth: 2 },
  tag: "Depth2",
};
const scalarRowsDepth1: ReviewCase = {
  schemaName: "depthScalarRowsSchema",
  schema: depthScalarRowsSchema,
  extra: { pathDepth: 1 },
  tag: "Depth1",
};
const tuplesDepth1: ReviewCase = {
  schemaName: "optionalTuplesSchema",
  schema: optionalTuplesSchema,
  extra: { pathDepth: 1 },
  tag: "Depth1",
};
const unionDepth1: ReviewCase = {
  schemaName: "variantObjectOnlySchema",
  schema: variantObjectOnlySchema,
  extra: { pathDepth: 1 },
  tag: "Depth1",
};
const variantArrayDepth3: ReviewCase = {
  schemaName: "variantArrayOnlySchema",
  schema: variantArrayOnlySchema,
  extra: { pathDepth: 3 },
  tag: "Depth3",
};
// Deeper rows under each narrowed budget: nested Rows pairs, a row union
// and row tuples must all still land inside it.
const deepRowsAt = (pathDepth: number): ReviewCase => ({
  ...nullableRowDeep,
  extra: { pathDepth },
  tag: `Depth${pathDepth}`,
});

describe.each(ALL_KITS)("module-layout outputs compile (%s)", (kit) => {
  const dir = freshTmpDir(`review-2026-12-module-${kit}`);
  const cases = [
    tupleInSection,
    nullableRowNested,
    nullableRowDeep,
    objectRowsDepth2,
    scalarRowsDepth1,
    tuplesDepth1,
    unionDepth1,
    variantArrayDepth3,
    deepRowsAt(1),
    deepRowsAt(2),
    deepRowsAt(3),
    deepRowsAt(4),
  ].map((testCase) => ({
    single: emitSingle(kit, testCase, dir),
    mod: emitModule(kit, testCase, dir),
  }));
  const [
    tupleSection,
    nullableRows,
    ,
    objectRows,
    scalarRows,
    tuples,
    union,
    variantArray,
  ] = cases;

  // E2. `geo: z.object({ coords: z.tuple([...]) })` as the schema's only
  // leaves: sections/GeoSection.tsx imported useTupleInSectionField from
  // "../hooks", which exported no field hook (TS2305).
  //
  // E3. `groups: z.array(z.object({ tags: z.array(z.string()) }).nullable())`
  // typed the nested array's item as
  //   NonNullable<NonNullable<Values["groups"]>[number]["tags"]>[number]
  // which indexes "tags" out of `{ tags: string[] } | null` (TS2339), in
  // both layouts.
  //
  // E4. The module layout's array section ignored --path-depth: at depth 2
  // an object row bound `items.${index}.name` and at depth 1 a scalar row
  // bound `tags.${index}`, both past the form's FieldPath ("No overload
  // matches this call"), and the kit sections imported from "../adapter",
  // which was not emitted. The same sweep found a root tuple and a root
  // union section binding `coords.0` and `shape.kind` at depth 1, and the
  // single-file layout leaving useVariantField unimported for a variant
  // array whose rows sit exactly at the budget.
  it("typechecks in both layouts", () => {
    expect(
      kitDiagnostics(
        kit,
        cases.flatMap((out) => [out.single.file, ...out.mod.written]),
        dir,
      ),
    ).toEqual([]);
  });

  it("exports the field hook a tuple inside an object section binds", () => {
    expect(tupleSection?.mod.content("hooks.ts")).toContain(
      "  useTupleInSectionField,",
    );
    expect(tupleSection?.mod.content("sections/GeoSection.tsx")).toContain(
      "useTupleInSectionField(`geo.coords.0`)",
    );
  });

  it("narrows a nullable row item before indexing a nested array out of it", () => {
    expect(nullableRows?.mod.content("sections/GroupsSection.tsx")).toContain(
      `NonNullable<NonNullable<NonNullable<NullableRowNestedValues["groups"]>[number]>["tags"]>[number]`,
    );
    expect(nullableRows?.single.code).toContain(
      `NonNullable<NonNullable<NonNullable<FormValues["groups"]>[number]>["tags"]>[number]`,
    );
  });

  it("leaves the depth TODO for rows past a narrowed budget", () => {
    const objectSection =
      objectRows?.mod.content("sections/ItemsSection.tsx") ?? "";
    expect(objectSection).toContain(
      '{/* TODO: path "items.${index}.name" exceeds formstand\'s typed FieldPath depth (2); bind by hand */}',
    );
    expect(objectSection).not.toContain("useDepthObjectRowsDepth2Field(");
    // The list itself is inside the budget: rows can be added and removed.
    expect(objectSection).toContain('useDepthObjectRowsDepth2FieldArray("items")');

    const scalarSection =
      scalarRows?.mod.content("sections/TagsSection.tsx") ?? "";
    expect(scalarSection).toContain(
      '{/* TODO: path "tags.${index}" exceeds formstand\'s typed FieldPath depth (1); bind by hand */}',
    );
    expect(scalarSection).not.toContain("useDepthScalarRowsDepth1Field(");
  });

  it("leaves the depth TODO for a root tuple or union with no room to bind", () => {
    const fixed = tuples?.mod.content("sections/FixedSection.tsx") ?? "";
    expect(fixed).toContain(
      '{/* TODO: path "fixed" exceeds formstand\'s typed FieldPath depth (1); bind by hand */}',
    );
    expect(fixed).not.toContain("Field(");
    const shape = union?.mod.content("sections/ShapeSection.tsx") ?? "";
    expect(shape).toContain(
      '{/* TODO: path "shape" exceeds formstand\'s typed FieldPath depth (1); bind by hand */}',
    );
    expect(shape).not.toContain("Field(");
  });

  it("imports the variant hook for a variant array whose rows sit at the budget", () => {
    expect(variantArray?.single.code).toContain("  useVariantField,");
  });
});

describe("rowTypeExpr", () => {
  const item = (schema: unknown) => {
    const ir = fromZod(schema);
    if (ir.kind !== "array") throw new Error("expected an array");
    return ir.item;
  };

  // Only an item that can be empty is wrapped, so every other array's
  // emitted types are what they were.
  it("wraps only a nullable or optional row item", () => {
    expect(
      rowTypeExpr("Item", item(nullableRowNestedSchema.shape.groups)),
    ).toBe("NonNullable<Item>");
    expect(rowTypeExpr("Item", item(depthObjectRowsSchema.shape.items))).toBe(
      "Item",
    );
  });
});

describe("variantArraysBindLeaves", () => {
  // `pay.tags.${index}` is three segments: it binds at a budget of 3 and
  // not at 2. The gate counted four.
  it("counts the row path a variant array's rows bind at", () => {
    const ir = fromZod(variantArrayOnlySchema);
    expect(variantArraysBindLeaves(ir, 3)).toBe(true);
    expect(variantArraysBindLeaves(ir, 2)).toBe(false);
  });
});
