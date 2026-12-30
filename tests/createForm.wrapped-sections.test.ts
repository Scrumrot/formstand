import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createForm } from "../src/core/createForm";
import { fieldSchemaAtPath } from "../src/core/validation";

// A field inside a wrapped section (shipping?: { zip, code }) is parsed
// alone, so a sibling's async rule stays quiet. The answers must be exactly
// the ones the full-form parse gives.

const wrappers: Readonly<Record<string, (s: z.ZodType) => z.ZodType>> = {
  optional: (s) => s.optional(),
  nullable: (s) => s.nullable(),
  "optional + nullable": (s) => s.nullable().optional(),
  default: (s) => s.default({ zip: "11111", code: "" }),
  prefault: (s) => s.prefault({ zip: "11111", code: "" }),
  readonly: (s) => s.readonly(),
};

const section = (code: z.ZodType) =>
  z.object({ zip: z.string().length(5, "five digits"), code });

describe.each(Object.entries(wrappers))("a section under %s", (_name, wrap) => {
  it("validates one field without the sibling's async rule", async () => {
    const check = vi.fn(async () => true);
    const schema = z.object({ ship: wrap(section(z.string().refine(check))) });
    const form = createForm(schema as z.ZodType<object, object>, {
      initialValues: { ship: { zip: "1", code: "" } },
    });
    const validate = form.validateFieldAsync as (
      path: string,
    ) => ReturnType<typeof form.validateFieldAsync>;
    expect(await validate("ship.zip")).toEqual({
      kind: "invalid",
      errors: ["five digits"],
    });
    expect(check).not.toHaveBeenCalled();
  });

  it.each([
    ["present and valid", { ship: { zip: "12345", code: "" } }],
    ["present and invalid", { ship: { zip: "1", code: "" } }],
    ["missing the key", { ship: { code: "" } }],
    ["undefined", { ship: undefined }],
    ["null", { ship: null }],
    ["absent", {}],
    ["the wrong shape", { ship: "x" }],
  ])("agrees with the full parse when the section is %s", (_state, values) => {
    const wrapped = wrap(section(z.string()));
    // A root check is what still forces the full parse.
    const errorsAt = (schema: z.ZodType) => {
      const form = createForm(schema as z.ZodType<object, object>, {
        initialValues: values,
      });
      (form.validateField as (path: string) => unknown)("ship.zip");
      return form.getState().errors;
    };
    expect(errorsAt(z.object({ ship: wrapped }))).toEqual(
      errorsAt(z.object({ ship: wrapped }).refine(() => true)),
    );
  });
});

describe("what still takes the full parse", () => {
  const shape = z.object({ zip: z.string() });
  it.each<[string, z.ZodType]>([
    ["a check inside the wrapper", shape.refine(() => true).optional()],
    ["a check on the wrapper", shape.optional().refine(() => true)],
    ["a catch", shape.catch({ zip: "" })],
    ["a pipe", shape.transform((v) => v)],
    ["a union", z.union([shape, z.object({ other: z.string() })])],
  ])("%s", (_name, ship) => {
    expect(fieldSchemaAtPath(z.object({ ship }), "ship.zip")).toBeNull();
  });

  it("steps through a wrapped array and its wrapped rows", () => {
    const zip = z.string();
    const rows = z.array(z.object({ zip }).optional()).nullable();
    expect(fieldSchemaAtPath(z.object({ rows }), "rows.0.zip")).toBe(zip);
  });
});
