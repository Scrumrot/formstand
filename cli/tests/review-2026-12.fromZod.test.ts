import { describe, expect, it } from "vitest";
import { z } from "zod";
import { emitZodSchema, todoFieldPaths, unmodeledCheckPaths } from "../src/codegen";
import { fromZod } from "../src/fromZod";
import type { FieldSpec } from "../src/ir";
import { collectTestPlan } from "../src/testCases";
import { emitComponentSpec } from "../src/testsEmit";

// The December 2026 review, zod walker: an outer .optional() lost behind
// .nonoptional(), empty literal and union lists emitted as selects with no
// option, and a .pipe() whose output side carries checks the sample never
// sees.

const fieldSpec = (ir: FieldSpec, name: string): FieldSpec => {
  if (ir.kind !== "object") throw new Error("expected object root");
  const field = ir.fields.find((candidate) => candidate.name === name);
  if (field === undefined) throw new Error(`no field "${name}"`);
  return field.spec;
};

describe(".nonoptional() only cancels the optionals inside it", () => {
  // The case used to walk the inner schema with the OUTER flags and then
  // force optional: false on the result, so a wrapper applied after
  // .nonoptional() was erased too: these four schemas accept a missing
  // value and all came out required.
  const schema = z.object({
    text: z.string().nonoptional().optional(),
    count: z.number().nonoptional().optional(),
    twice: z.string().optional().nonoptional().optional(),
    seeded: z.number().nonoptional().default(5),
    required: z.string().optional().nonoptional(),
    nullableInside: z.string().nullable().optional().nonoptional(),
  });
  const ir = fromZod(schema);

  it("an optional or default applied after .nonoptional() survives", () => {
    expect(fieldSpec(ir, "text").optional).toBe(true);
    expect(fieldSpec(ir, "count").optional).toBe(true);
    expect(fieldSpec(ir, "twice").optional).toBe(true);
    const seeded = fieldSpec(ir, "seeded");
    expect(seeded.optional).toBe(true);
    expect(seeded.defaultValue).toBe(5);
  });

  it(".optional().nonoptional() is still required, and nullable passes through", () => {
    expect(fieldSpec(ir, "required").optional).toBe(false);
    const nullableInside = fieldSpec(ir, "nullableInside");
    expect(nullableInside.optional).toBe(false);
    expect(nullableInside.nullable).toBe(true);
  });

  it("the flags agree with what the schema itself accepts", () => {
    expect(schema.shape.text.safeParse(undefined).success).toBe(true);
    expect(schema.shape.seeded.safeParse(undefined).success).toBe(true);
    expect(schema.shape.required.safeParse(undefined).success).toBe(false);
  });
});

describe("an empty literal or union list degrades like an empty enum", () => {
  // z.literal([]) and z.union([]) construct without complaint and reject
  // every value. Both walked to { kind: "enum", options: [] }: a select
  // with no option and, in the generated-schema modes, z.enum([]), with no
  // TODO and no warning, while z.enum([]) already degraded loudly.
  const ir = fromZod(
    z.object({
      literal: z.literal([]),
      union: z.union([]),
      // The types demand one branch; the runtime does not.
      discriminated: z.discriminatedUnion("kind", [] as never),
      emptyEnum: z.enum([]),
      fine: z.literal("only"),
      fineUnion: z.union([z.literal("a"), z.literal("b")]),
    }),
  );

  it("each one is a string stand-in with a TODO naming the reason", () => {
    const literal = fieldSpec(ir, "literal");
    expect(literal.kind).toBe("string");
    expect(literal.todo).toBe(
      "empty literal has no option to choose from; defaulted to string",
    );
    const union = fieldSpec(ir, "union");
    expect(union.kind).toBe("string");
    expect(union.todo).toBe(
      "empty union has no option to choose from; defaulted to string",
    );
    // A discriminated union with no branch walked to a union spec with no
    // variant (a discriminant select with nothing in it); same reason.
    const discriminated = fieldSpec(ir, "discriminated");
    expect(discriminated.kind).toBe("string");
    expect(discriminated.todo).toBe(union.todo);
    expect(fieldSpec(ir, "emptyEnum").todo).toContain("empty enum");
    expect(todoFieldPaths(ir).map((site) => site.path)).toEqual([
      "literal",
      "union",
      "discriminated",
      "emptyEnum",
    ]);
  });

  it("no z.enum([]) reaches an emitted schema", () => {
    expect(emitZodSchema(ir, "s")).not.toContain("z.enum([])");
  });

  it("a literal or a union that has options still walks to an enum", () => {
    const fine = fieldSpec(ir, "fine");
    expect(fine.kind === "enum" ? fine.options : null).toEqual(["only"]);
    const fineUnion = fieldSpec(ir, "fineUnion");
    expect(fineUnion.kind === "enum" ? fineUnion.options : null).toEqual([
      "a",
      "b",
    ]);
  });
});

describe("a pipe whose output side validates is recorded as unmodeled", () => {
  // The walk reads only the input side of a pipe (form values are typed as
  // z.input), which is right for the control. But these output sides
  // REJECT values, and nothing recorded that: the spec's round trip ran
  // live with the sample "filled" and failed on its own fixture.
  const schema = z.object({
    long: z.string().pipe(z.string().min(10)),
    flag: z.stringbool(),
    parsed: z.string().transform(Number).pipe(z.number().min(1)),
    coerced: z.string().pipe(z.coerce.number<string>().min(1)),
    refinedIn: z.string().regex(/^a/).pipe(z.string().min(2)),
    plainTransform: z.string().transform((value) => value.trim()),
    pipeToTransform: z.string().pipe(z.transform((value) => Number(value))),
    untouched: z.string(),
  });
  const ir = fromZod(schema);

  it("the input side is still the field", () => {
    expect(fieldSpec(ir, "long").kind).toBe("string");
    expect(fieldSpec(ir, "flag").kind).toBe("string");
    expect(fieldSpec(ir, "parsed").kind).toBe("string");
    expect(fieldSpec(ir, "coerced").kind).toBe("string");
    expect(fieldSpec(ir, "long").todo).toBeUndefined();
  });

  it("a validating output side adds \"pipe\", merged after the input side's own checks", () => {
    expect(unmodeledCheckPaths(ir)).toEqual([
      { path: "long", checks: ["pipe"] },
      { path: "flag", checks: ["pipe"] },
      { path: "parsed", checks: ["pipe"] },
      { path: "coerced", checks: ["pipe"] },
      { path: "refinedIn", checks: ["regex", "pipe"] },
    ]);
  });

  it("a bare transform on the output side rejects nothing and stays unmarked", () => {
    expect(fieldSpec(ir, "plainTransform").unmodeledChecks).toBeUndefined();
    expect(fieldSpec(ir, "pipeToTransform").unmodeledChecks).toBeUndefined();
    expect(fieldSpec(ir, "untouched").unmodeledChecks).toBeUndefined();
  });

  it("the generated spec skips its round trip over them", () => {
    const spec = emitComponentSpec({
      runner: "vitest",
      formName: "PipeForm",
      schemaImport: { name: "pipeSchema", from: "./pipeSchema", kind: "named" },
      ir,
      plan: collectTestPlan(ir),
      componentImport: "./PipeForm",
      skipRender: false,
      asyncSchema: false,
      optionsProps: [],
    });
    expect(spec).toContain(
      'it.skip("filled with valid values, submit resolves the parsed payload"',
    );
    expect(spec).toContain('"long" (pipe)');
  });
});
