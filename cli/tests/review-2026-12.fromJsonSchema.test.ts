import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli";
import { emitZodSchema } from "../src/codegen";
import { fromJsonSchema } from "../src/fromJsonSchema";
import type { FieldSpec } from "../src/ir";
import { collectTestPlan } from "../src/testCases";
import {
  captureStderr,
  freshTmpDir,
  listFiles,
  specPaths,
  typecheckDiagnostics,
} from "./helpers";

// The December 2026 review, JSON Schema walker: an allOf around a $ref to
// an untyped enum merged into an empty object, `nullable` beside oneOf or
// anyOf was dropped, an empty oneOf or anyOf became z.enum([]), a JSON
// pointer indexed arrays with Number(), and a negative length bound reached
// the validator and crashed the generated-tests plan.

const OPTS = { source: "review.json", fallbackName: "review" } as const;

const walkProps = (
  properties: Readonly<Record<string, unknown>>,
  extra: Readonly<Record<string, unknown>> = {},
): FieldSpec =>
  fromJsonSchema(
    {
      type: "object",
      properties,
      required: Object.keys(properties),
      ...extra,
    },
    OPTS,
  ).ir;

const fieldSpec = (ir: FieldSpec, name: string): FieldSpec => {
  if (ir.kind !== "object") throw new Error("expected object root");
  const field = ir.fields.find((candidate) => candidate.name === name);
  if (field === undefined) throw new Error(`no field "${name}"`);
  return field.spec;
};

describe("allOf around a $ref to an untyped enum, const or oneOf", () => {
  // The merge test accepted any untyped branch as "an object or a
  // constraint", so `Choice: { enum: ["a", "b"] }` (no `type`) merged into
  // an object with no properties: z.object({}).nullable(), no TODO. Only
  // the typed spelling (`type: "string"`) reached the single-branch path.
  const ir = walkProps(
    {
      nullableChoice: { allOf: [{ $ref: "#/$defs/Choice" }], nullable: true },
      choice: { allOf: [{ $ref: "#/$defs/Choice" }] },
      constant: { allOf: [{ $ref: "#/$defs/Constant" }], description: "Site" },
      described: { allOf: [{ $ref: "#/$defs/Described" }] },
      typed: { allOf: [{ $ref: "#/$defs/TypedChoice" }], nullable: true },
      list: { allOf: [{ $ref: "#/$defs/UntypedList" }] },
      formatted: { allOf: [{ $ref: "#/$defs/UntypedFormat" }] },
      merged: {
        allOf: [{ $ref: "#/$defs/Base" }, { required: ["id"] }],
        nullable: true,
      },
      siteKeyword: { allOf: [{ $ref: "#/$defs/Base" }], format: "x-internal" },
    },
    {
      $defs: {
        Choice: { enum: ["a", "b"] },
        Constant: { const: "k" },
        Described: {
          oneOf: [
            { const: "x", description: "The x" },
            { const: "y", description: "The y" },
          ],
        },
        TypedChoice: { type: "string", enum: ["a", "b"] },
        UntypedList: { items: { type: "string" } },
        UntypedFormat: { format: "email" },
        Base: { properties: { id: { type: "string" } } },
      },
    },
  );

  it("the enum comes through, with the site's nullable", () => {
    const nullableChoice = fieldSpec(ir, "nullableChoice");
    expect(nullableChoice).toMatchObject({
      kind: "enum",
      options: ["a", "b"],
      nullable: true,
    });
    expect(nullableChoice.todo).toBeUndefined();
    expect(fieldSpec(ir, "choice")).toMatchObject({
      kind: "enum",
      options: ["a", "b"],
      nullable: false,
    });
  });

  it("an untyped const and an untyped oneOf of consts come through too", () => {
    expect(fieldSpec(ir, "constant")).toMatchObject({
      kind: "enum",
      options: ["k"],
      description: "Site",
    });
    expect(fieldSpec(ir, "described")).toMatchObject({
      kind: "enum",
      options: ["x", "y"],
    });
  });

  it("an untyped branch that is not an object is never an empty section", () => {
    // `items` or `format` with no `type` is not an object either: it walks
    // as the single branch, which names what is missing.
    expect(fieldSpec(ir, "list").kind).not.toBe("object");
    expect(fieldSpec(ir, "list").todo).toBeDefined();
    expect(fieldSpec(ir, "formatted").kind).not.toBe("object");
    expect(emitZodSchema(ir, "s")).not.toContain("z.object({})");
  });

  it("the typed spelling and a real object merge are unchanged", () => {
    expect(fieldSpec(ir, "typed")).toMatchObject({
      kind: "enum",
      options: ["a", "b"],
      nullable: true,
    });
    const merged = fieldSpec(ir, "merged");
    if (merged.kind !== "object") throw new Error("expected object");
    expect(merged.nullable).toBe(true);
    expect(merged.fields.map((field) => field.name)).toEqual(["id"]);
    expect(merged.fields[0]?.spec.optional).toBe(false);
    // The refusal is about BRANCHES. A value keyword on the allOf site
    // itself still layers onto the merged object, as it did.
    const siteKeyword = fieldSpec(ir, "siteKeyword");
    if (siteKeyword.kind !== "object") throw new Error("expected object");
    expect(siteKeyword.fields.map((field) => field.name)).toEqual(["id"]);
  });
});

describe("nullable beside oneOf or anyOf reaches the IR", () => {
  // The oneOf/anyOf branch returned before the type switch's nullable
  // merge, so OpenAPI 3.0's `nullable: true` at the site was dropped: a
  // discriminated union and an enum of consts both came out non-nullable.
  const ir = walkProps(
    {
      payment: {
        oneOf: [{ $ref: "#/$defs/Card" }, { $ref: "#/$defs/Bank" }],
        discriminator: { propertyName: "method" },
        nullable: true,
      },
      choice: { oneOf: [{ const: "a" }, { const: "b" }], nullable: true },
      anyChoice: { anyOf: [{ const: "a" }, { const: "b" }], nullable: true },
      plain: { oneOf: [{ const: "a" }, { const: "b" }] },
      unsupported: {
        oneOf: [{ type: "string" }, { type: "number" }],
        nullable: true,
      },
    },
    {
      $defs: {
        Card: {
          type: "object",
          properties: { method: { const: "card" }, number: { type: "string" } },
          required: ["method", "number"],
        },
        Bank: {
          type: "object",
          properties: { method: { const: "bank" }, iban: { type: "string" } },
          required: ["method", "iban"],
        },
      },
    },
  );

  it("a discriminated union and a const enum are nullable", () => {
    expect(fieldSpec(ir, "payment")).toMatchObject({
      kind: "union",
      nullable: true,
    });
    expect(fieldSpec(ir, "choice")).toMatchObject({
      kind: "enum",
      options: ["a", "b"],
      nullable: true,
    });
    expect(fieldSpec(ir, "anyChoice")).toMatchObject({
      kind: "enum",
      nullable: true,
    });
    const schema = emitZodSchema(ir, "s");
    expect(schema).toMatch(/payment: z\.discriminatedUnion\([\s\S]*?\]\)\.nullable\(\),/);
    expect(schema).toContain('choice: z.enum(["a", "b"]).nullable(),');
  });

  it("without the keyword nothing is nullable, and a TODO fallback keeps the flag", () => {
    expect(fieldSpec(ir, "plain").nullable).toBe(false);
    const unsupported = fieldSpec(ir, "unsupported");
    expect(unsupported.todo).toContain("oneOf/anyOf without a discriminator");
    expect(unsupported.nullable).toBe(true);
  });
});

describe("an empty oneOf or anyOf is named, not emitted as z.enum([])", () => {
  // "Every branch is a string const" holds for no branches at all, so
  // { oneOf: [] } walked to an enum with no option and z.enum([]), a
  // schema nothing can satisfy, with no TODO. { enum: [] } already degraded.
  const ir = walkProps({
    one: { oneOf: [] },
    any: { anyOf: [] },
    tagged: { oneOf: [], discriminator: { propertyName: "kind" } },
    list: { enum: [] },
  });

  it("each degrades to a text field with a TODO", () => {
    ["one", "any", "tagged"].forEach((name) => {
      const spec = fieldSpec(ir, name);
      expect(spec.kind, name).toBe("string");
      expect(spec.todo, name).toBe(
        "empty oneOf/anyOf has no branch to choose from; defaulted to string",
      );
    });
    expect(fieldSpec(ir, "list").todo).toContain("empty enum");
    expect(emitZodSchema(ir, "s")).not.toContain("z.enum([])");
  });
});

describe("a JSON pointer indexes an array by a canonical index only", () => {
  // resolvePointer read array segments through Number(), which accepts far
  // more than RFC 6901 does: "" and " " are 0, "0x1", "1e0" and "01" are 1.
  // A pointer that should dangle resolved to an item instead.
  const document = {
    type: "object",
    properties: {
      pair: {
        type: "array",
        prefixItems: [{ type: "number" }, { type: "boolean" }],
      },
    },
  };
  const base = "#/properties/pair/prefixItems";
  const kindAt = (pointer: string): string =>
    fromJsonSchema(document, { ...OPTS, select: pointer }).ir.kind;

  it("canonical indices resolve", () => {
    expect(kindAt(`${base}/0`)).toBe("number");
    expect(kindAt(`${base}/1`)).toBe("boolean");
  });

  it.each(["", "%20", "0x1", "1e0", "01", "1.0", "+1", "-0", "2", "length"])(
    'the segment "%s" does not resolve',
    (segment) => {
      expect(() => kindAt(`${base}/${segment}`)).toThrow(/does not resolve/);
    },
  );

  it("a $ref through a bad index degrades to the dangling-ref TODO", () => {
    const ir = fromJsonSchema(
      {
        type: "object",
        properties: {
          pair: document.properties.pair,
          alias: { $ref: `${base}/01` },
          real: { $ref: `${base}/1` },
        },
      },
      OPTS,
    ).ir;
    expect(fieldSpec(ir, "alias").todo).toContain("does not resolve");
    expect(fieldSpec(ir, "real").kind).toBe("boolean");
  });
});

describe("a length bound that is not a non-negative integer is refused", () => {
  // maxLength: -2 rode into the validator as z.string().max(-2), and with
  // --tests the plan built its "too long" sample with "x".repeat(-1): the
  // run died on `error: Invalid count value: -1`, naming no field.
  const ir = walkProps({
    negativeMax: { type: "string", maxLength: -2 },
    minusOne: { type: "string", maxLength: -1 },
    negativeMin: { type: "string", minLength: -3 },
    fractional: { type: "string", minLength: 2.5 },
    negativeItems: { type: "array", items: { type: "string" }, minItems: -1 },
    fine: { type: "string", minLength: 0, maxLength: 12 },
    fineItems: { type: "array", items: { type: "string" }, minItems: 1 },
  });

  it("the string degrades with a TODO naming the keyword and the value", () => {
    expect(fieldSpec(ir, "negativeMax")).toMatchObject({
      kind: "string",
      todo: "maxLength -2 is not a non-negative integer; defaulted to string",
    });
    expect(fieldSpec(ir, "minusOne").todo).toContain("maxLength -1");
    expect(fieldSpec(ir, "negativeMin").todo).toContain("minLength -3");
    expect(fieldSpec(ir, "fractional").todo).toContain("minLength 2.5");
    expect(fieldSpec(ir, "negativeMax")).not.toHaveProperty("checks");
  });

  it("an array keeps its rows, drops the bound and carries the TODO", () => {
    const negativeItems = fieldSpec(ir, "negativeItems");
    expect(negativeItems.kind).toBe("array");
    expect(negativeItems).not.toHaveProperty("checks");
    expect(negativeItems.todo).toBe(
      "minItems -1 is not a non-negative integer; the bound is not generated",
    );
  });

  it("legal bounds are untouched", () => {
    expect(fieldSpec(ir, "fine")).toMatchObject({
      checks: { minLength: 0, maxLength: 12 },
    });
    expect(fieldSpec(ir, "fine").todo).toBeUndefined();
    expect(fieldSpec(ir, "fineItems")).toMatchObject({ checks: { minLength: 1 } });
  });

  it("no negative bound reaches the schema, and the plan is built", () => {
    const schema = emitZodSchema(ir, "s");
    expect(schema).not.toMatch(/\.(min|max)\(-/);
    expect(schema).not.toContain(".min(2.5)");
    expect(() => collectTestPlan(ir)).not.toThrow();
  });

  it("the CLI run with --tests succeeds and warns per field", async () => {
    const dir = freshTmpDir("review-2026-12-length-bounds");
    const input = path.join(dir, "bounds.json");
    fs.writeFileSync(
      input,
      JSON.stringify({
        type: "object",
        title: "Bounds",
        properties: {
          code: { type: "string", maxLength: -2 },
          tags: { type: "array", items: { type: "string" }, minItems: -1 },
        },
        required: ["code", "tags"],
      }),
      "utf8",
    );
    const out = path.join(dir, "single", "BoundsForm.tsx");
    const moduleDir = path.join(dir, "module");
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const text = await captureStderr(async () => {
      expect(await main([input, "--out", out, "--tests", "vitest"])).toBe(0);
      expect(
        await main([input, "--layout", "module", "--out", moduleDir]),
      ).toBe(0);
    });
    expect(text).toContain(
      'warning: field "code": maxLength -2 is not a non-negative integer',
    );
    expect(text).toContain(
      'warning: field "tags": minItems -1 is not a non-negative integer',
    );
    expect(text).not.toContain("Invalid count value");
    // The array with a TODO still emits a row list that compiles, in both
    // layouts, and the spec beside the single file compiles with them.
    const generated = listFiles(dir).filter((file) => file !== input);
    expect(generated.some((file) => file.endsWith("BoundsForm.test.tsx"))).toBe(
      true,
    );
    expect(typecheckDiagnostics(generated, specPaths)).toEqual([]);
  });
});
