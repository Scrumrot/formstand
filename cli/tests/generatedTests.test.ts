import { describe, expect, it } from "vitest";
import { z } from "zod";
import { fromZod } from "../src/fromZod";
import { collectTestPlan, emitValidValues } from "../src/testCases";
import { emitComponentSpec, emitPlaywrightSpec } from "../src/testsEmit";
import { main } from "../src/cli";
import fs from "node:fs";
import path from "node:path";
import { freshTmpDir } from "./helpers";

// Generated tests (--tests; design: cli/design/generated-tests.md). The
// EXECUTION proof lives in the root suite (tests/generatedSpec.test.tsx
// imports an emitted spec so its cases run against the library source);
// these tests pin the plan derivation, the emitted shapes, the honest
// degradations, and the CLI wiring.

const schema = z.object({
  email: z.email(),
  quantity: z.number(),
  tier: z.enum(["basic", "pro"]),
  notes: z.string().optional(),
  agreed: z.boolean(),
  shipping: z.object({ city: z.string() }),
});

const ir = fromZod(schema);
const plan = collectTestPlan(ir);
const schemaImport = {
  name: "orderSchema",
  from: "./orderSchema",
  kind: "named",
} as const;

const spec = (
  overrides: Partial<Parameters<typeof emitComponentSpec>[0]> = {},
): string =>
  emitComponentSpec({
    runner: "vitest",
    formName: "OrderForm",
    schemaImport,
    ir,
    plan,
    componentImport: "./OrderForm",
    skipRender: false,
    asyncSchema: false,
    optionsProps: [],
    ...overrides,
  });

describe("the test plan derives only what the IR carries", () => {
  it("blank-invalid means numbers, dates, enums, and formatted strings", () => {
    expect(plan.requiredPaths.map((entry) => entry.path)).toEqual([
      "email",
      "quantity",
      "tier",
    ]);
    // A bare required string accepts the seeded "", a boolean accepts
    // false, and optionals never gate, none of them is a case.
  });

  it("format checks carry rejecting and passing samples", () => {
    expect(plan.formatChecks).toEqual([
      {
        path: "email",
        label: "Email",
        format: "email",
        bad: "not-an-email",
        good: "tim@example.com",
      },
    ]);
  });

  it("the valid literal parses through the schema it was derived from", () => {
    const literal = new Function(`return ${emitValidValues(ir)};`)() as unknown;
    expect(schema.safeParse(literal).success).toBe(true);
  });
});

describe("samples the spec can actually pass", () => {
  it("a sub-unit exclusive window samples its midpoint, not the bound", () => {
    // gt(0).lt(1): the unit-stepped candidates (1 from below, 0 from
    // above) cross, and min() of them used to hand back 0, which gt(0)
    // rejects: the spec failed on its own valid sample, and the bound
    // probe filled the SAME value as "bad" and "good".
    const ratioSchema = z.object({ ratio: z.number().gt(0).lt(1) });
    const ratioPlan = collectTestPlan(fromZod(ratioSchema));
    expect(ratioPlan.boundChecks).toEqual([
      { path: "ratio", label: "Ratio", reason: "at or below 0", bad: "0", good: "0.5" },
    ]);
    expect(ratioPlan.validValues).toContain("ratio: 0.5");
    const values: unknown = new Function(`return ${ratioPlan.validValues};`)();
    expect(ratioSchema.safeParse(values).success).toBe(true);
  });

  it("a one-sided or unit-wide window keeps the edge sample", () => {
    const plan2 = collectTestPlan(
      fromZod(
        z.object({
          below: z.number().lt(1),
          exact: z.number().min(5).max(5),
          narrowInt: z.int().gte(0.2).lt(1.5),
        }),
      ),
    );
    expect(plan2.validValues).toContain("below: 0");
    expect(plan2.validValues).toContain("exact: 5");
    expect(plan2.validValues).toContain("narrowInt: 1");
  });

  it("a degraded leaf skips the round trip and names the path", () => {
    const degradedIr = fromZod(
      z.object({ name: z.string(), meta: z.record(z.string(), z.string()) }),
    );
    const out = emitComponentSpec({
      runner: "vitest",
      formName: "MetaForm",
      schemaImport: { name: "metaSchema", from: "./metaSchema", kind: "named" },
      ir: degradedIr,
      plan: collectTestPlan(degradedIr),
      componentImport: "./MetaForm",
      skipRender: false,
      asyncSchema: false,
      optionsProps: [],
    });
    expect(out).toContain(
      'it.skip("filled with valid values, submit resolves the parsed payload"',
    );
    expect(out).toContain('// Degraded field(s) in the schema: "meta".');
    // The literal itself stays: it must still typecheck against FormValues.
    expect(out).toContain('meta: "filled"');
    // A healthy schema keeps the live round trip.
    expect(spec()).toContain(
      'it("filled with valid values, submit resolves the parsed payload"',
    );
  });
});

describe("probe titles stay unique", () => {
  it("a label shared by two sections carries its path in the title", () => {
    // Two "Email" fields: identical titles would make two cases
    // indistinguishable in the runner's report.
    const dupIr = fromZod(
      z.object({
        shipping: z.object({ email: z.email() }),
        billing: z.object({ email: z.email(), zip: z.string().min(3) }),
      }),
    );
    const out = emitComponentSpec({
      runner: "vitest",
      formName: "DupForm",
      schemaImport: { name: "dupSchema", from: "./dupSchema", kind: "named" },
      ir: dupIr,
      plan: collectTestPlan(dupIr),
      componentImport: "./DupForm",
      skipRender: false,
      asyncSchema: false,
      optionsProps: [],
    });
    expect(out).toContain(
      'it("Email (shipping.email) rejects a value that is not a valid email"',
    );
    expect(out).toContain(
      'it("Email (billing.email) rejects a value that is not a valid email"',
    );
    // A unique label keeps the plain title.
    expect(out).toContain('it("Zip rejects a value shorter than 3 characters"');
    expect(out).not.toContain('it("Email rejects');
  });
});

describe("the component spec", () => {
  it("asserts presence at every blank-invalid path and round-trips schema.parse", () => {
    const code = spec();
    // Own-key assertions since the December 2026 review (indexing the error
    // map read Object.prototype for a field named toString).
    expect(code).toContain(`expect(Object.keys(result.errors)).toContain("email");`);
    expect(code).toContain(`expect(Object.keys(result.errors)).toContain("quantity");`);
    expect(code).toContain(
      "expect(result.data).toEqual(orderSchema.parse(validValues));",
    );
    expect(code).toContain(`fillAndBlurField(form, "email", "not-an-email");`);
  });

  it("jest flavor is the same body without the vitest globals import", () => {
    const jest = spec({ runner: "jest" });
    expect(jest).not.toContain(`from "vitest"`);
    expect(jest).toContain("a blank submit reports the fields");
  });

  it("an async schema skips submit cases with the stub seam named", () => {
    const code = spec({ asyncSchema: true });
    expect(code).toContain("it.skip(");
    expect(code).toContain("stub its");
    expect(code).toContain("await form.validateFieldsAsync(");
  });

  it("skipRender emits the render cases as it.skip with the reason", () => {
    const code = spec({
      skipRender: true,
      skipRenderReason: "kit output renders inside its provider",
    });
    expect(code).toContain("// kit output renders inside its provider");
    expect(code).toContain(
      `it.skip("a blank submit marks the first blank-invalid control"`,
    );
  });

  it("a configured renderWrapper wraps the render", () => {
    const code = spec({ renderWrapper: "../test/renderWithProviders" });
    expect(code).toContain(
      `import { RenderWrapper } from "../test/renderWithProviders";`,
    );
    expect(code).toContain("{ wrapper: RenderWrapper }");
  });
});

describe("the playwright spec", () => {
  it("drives by role and label against the configured base", () => {
    const code = emitPlaywrightSpec({
      formName: "OrderForm",
      plan,
      baseURL: "http://localhost:5173",
      route: "/order",
    });
    expect(code).toContain(`test.use({ baseURL: "http://localhost:5173" });`);
    expect(code).toContain(`await page.goto("/order");`);
    expect(code).toContain(
      `page.getByRole("button", { name: /submit/i }).click();`,
    );
    expect(code).toContain(`page.getByLabel("Email")`);
  });
});

describe("the CLI wiring", () => {
  const writeSchema = (dir: string): string => {
    const file = path.join(dir, "orderSchema.ts");
    fs.writeFileSync(
      file,
      `import { z } from "zod";\nexport const orderSchema = z.object({ email: z.email(), quantity: z.number() });\n`,
      "utf8",
    );
    return file;
  };

  it("--tests vitest writes the spec beside the component", async () => {
    const dir = freshTmpDir("gen-tests-single");
    const input = writeSchema(dir);
    const out = path.join(dir, "OrderForm.tsx");
    expect(
      await main([input, "--export", "orderSchema", "--tests", "vitest", "--out", out]),
    ).toBe(0);
    const specPath = path.join(dir, "OrderForm.test.tsx");
    expect(fs.existsSync(specPath)).toBe(true);
    expect(fs.readFileSync(specPath, "utf8")).toContain(
      `import { OrderForm } from "./OrderForm";`,
    );
  });

  it("--tests without --out is a loud error", async () => {
    const dir = freshTmpDir("gen-tests-noout");
    const input = writeSchema(dir);
    expect(await main([input, "--export", "orderSchema", "--tests", "vitest"])).toBe(1);
  });

  it("--tests vitest,jest is a loud error (same spec, different globals)", async () => {
    const dir = freshTmpDir("gen-tests-both");
    const input = writeSchema(dir);
    expect(
      await main([
        input,
        "--export",
        "orderSchema",
        "--tests",
        "vitest,jest",
        "--out",
        path.join(dir, "OrderForm.tsx"),
      ]),
    ).toBe(1);
  });

  it("an unknown runner is a parse error", async () => {
    const dir = freshTmpDir("gen-tests-unknown");
    const input = writeSchema(dir);
    expect(
      await main([
        input,
        "--tests",
        "mocha",
        "--out",
        path.join(dir, "OrderForm.tsx"),
      ]),
    ).toBe(1);
  });

  it("playwright without a configured baseURL is skipped with a note, not emitted", async () => {
    const dir = freshTmpDir("gen-tests-pw");
    const input = writeSchema(dir);
    const out = path.join(dir, "OrderForm.tsx");
    expect(
      await main([
        input,
        "--export",
        "orderSchema",
        "--tests",
        "playwright",
        "--out",
        out,
      ]),
    ).toBe(0);
    expect(fs.existsSync(path.join(dir, "OrderForm.e2e.ts"))).toBe(false);
  });

  it("the module layout writes the spec into the module folder", async () => {
    const dir = freshTmpDir("gen-tests-module");
    const input = writeSchema(dir);
    const out = path.join(dir, "order-module");
    expect(
      await main([
        input,
        "--export",
        "orderSchema",
        "--layout",
        "module",
        "--tests",
        "vitest",
        "--out",
        out,
      ]),
    ).toBe(0);
    expect(fs.existsSync(path.join(out, "OrderForm.test.tsx"))).toBe(true);
  });
});
