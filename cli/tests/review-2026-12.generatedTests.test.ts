import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { main } from "../src/cli";
import { fromJsonSchema } from "../src/fromJsonSchema";
import { fromZod } from "../src/fromZod";
import type { FieldSpec } from "../src/ir";
import { collectTestPlan } from "../src/testCases";
import { emitComponentSpec, emitPlaywrightSpec } from "../src/testsEmit";
import {
  captureStderr,
  freshTmpDir,
  specPaths,
  typecheckDiagnostics,
} from "./helpers";

// The December 2026 review, generated tests (--tests): cases the emitted
// spec could not pass or could not compile. A field past the path-depth
// budget still got cases, a format render case queried a label two controls
// share, a bound probe filled a "good" value an unmodeled check refuses,
// a field named after an Object.prototype member read the inherited
// function instead of its error, and an absurd length bound crashed the
// plan.

const specFor = (
  ir: FieldSpec,
  formName = "ReviewForm",
  pathDepth?: number,
): string =>
  emitComponentSpec({
    runner: "vitest",
    formName,
    schemaImport: { name: "reviewSchema", from: "./reviewSchema", kind: "named" },
    ir,
    plan:
      pathDepth === undefined
        ? collectTestPlan(ir)
        : collectTestPlan(ir, pathDepth),
    componentImport: `./${formName}`,
    skipRender: false,
    asyncSchema: false,
    optionsProps: [],
    ...(pathDepth === undefined ? {} : { pathDepth }),
  });

// `leaf` nested under `names`, outermost first.
const nest = (names: readonly string[], leaf: z.ZodType): z.ZodType =>
  names.reduceRight<z.ZodType>((inner, name) => z.object({ [name]: inner }), leaf);

describe("a field past the path-depth budget gets no cases", () => {
  // The component binds nothing at a 10-segment path (it emits a depth
  // TODO), but the plan walked on: the spec called fillAndBlurField(form,
  // "a.b.c.d.e.f.g.h.i.j", ...), a path outside the typed union (TS2345),
  // and queried screen.getByLabelText("J") for a control that is not
  // rendered.
  const deep = "a.b.c.d.e.f.g.h.i.j";
  const atBudget = "k.l.m.n.o.p.q.r.s";
  const schema = z.object({
    a: nest(deep.split(".").slice(1), z.email()),
    k: nest(atBudget.split(".").slice(1), z.string().min(3)),
    top: z.email(),
  });
  // The walker budget must reach the 10-segment leaf truthfully (the CLI
  // derives path budget + 2), so the PATH budget is what excludes it.
  const ir = fromZod(schema, 12);

  it("the plan skips it in every list, and keeps a field exactly at the budget", () => {
    const plan = collectTestPlan(ir);
    const paths = [
      ...plan.requiredPaths,
      ...plan.formatChecks,
      ...plan.boundChecks,
    ].map((entry) => entry.path);
    expect(paths).not.toContain(deep);
    expect(paths).toContain(atBudget);
    expect(plan.labelFills.map((fill) => fill.label)).toEqual(["S", "Top"]);
    expect(plan.firstInvalidLabel).toBe("S");
  });

  it("neither spec mentions the over-budget path or its label", () => {
    const spec = specFor(ir);
    // The path still appears as nested keys in the value literals; what
    // must not exist is a case addressing it.
    expect(spec).not.toContain(`"${deep}"`);
    expect(spec).not.toContain('getByLabelText("J")');
    expect(spec).toContain(`fillAndBlurField(form, "${atBudget}", "xx");`);
    const e2e = emitPlaywrightSpec({
      formName: "ReviewForm",
      plan: collectTestPlan(ir),
      baseURL: "http://localhost:5173",
      route: "/",
    });
    expect(e2e).not.toContain('getByLabel("J")');
    expect(e2e).toContain('getByLabel("S")');
  });

  it("a wider --path-depth brings the field back", () => {
    const plan = collectTestPlan(ir, 12);
    expect(plan.formatChecks.map((check) => check.path)).toEqual([deep, "top"]);
    expect(plan.labelFills.map((fill) => fill.label)).toContain("J");
    // And a narrower one removes what the default kept.
    expect(
      collectTestPlan(ir, 8).boundChecks.map((check) => check.path),
    ).toEqual([]);
  });

  it("the CLI passes the run's budget, and the emitted spec compiles", async () => {
    const dir = freshTmpDir("review-2026-12-depth-cases");
    const input = path.join(dir, "deepSchema.ts");
    const object = (names: readonly string[], leaf: string): string =>
      names.reduceRight((inner, name) => `z.object({ ${name}: ${inner} })`, leaf);
    fs.writeFileSync(
      input,
      [
        `import { z } from "zod";`,
        "export const deepSchema = z.object({",
        `  a: ${object(deep.split(".").slice(1), "z.email()")},`,
        `  k: ${object(atBudget.split(".").slice(1), "z.string().min(3)")},`,
        "  top: z.email(),",
        "});",
        "",
      ].join("\n"),
      "utf8",
    );
    const out = path.join(dir, "DeepForm.tsx");
    const widened = path.join(dir, "wide", "DeepForm.tsx");
    fs.mkdirSync(path.dirname(widened), { recursive: true });
    await captureStderr(async () => {
      expect(await main([input, "--out", out, "--tests", "vitest"])).toBe(0);
      expect(
        await main([input, "--out", widened, "--tests", "vitest", "--path-depth", "10"]),
      ).toBe(0);
    });
    const spec = fs.readFileSync(path.join(dir, "DeepForm.test.tsx"), "utf8");
    expect(spec).not.toContain(`"${deep}"`);
    expect(spec).not.toContain('getByLabelText("J")');
    expect(fs.readFileSync(path.join(dir, "wide", "DeepForm.test.tsx"), "utf8")).toContain(
      `fillAndBlurField(form, "${deep}", "not-an-email");`,
    );
    // Before the fix this reported TS2345 on the fillAndBlurField call.
    expect(
      typecheckDiagnostics(
        [out, path.join(dir, "DeepForm.test.tsx")],
        specPaths,
      ),
    ).toEqual([]);
  });
});

describe("the format render case needs a label only one control carries", () => {
  // firstInvalidLabel and the label fills were uniqueness-filtered, the
  // format render case was not: with shipping.email and billing.email it
  // emitted screen.getByLabelText("Email"), which throws "Found multiple
  // elements" before the assertion runs.
  const address = z.object({ email: z.email() });

  it("the first format check with a unique label is the one rendered", () => {
    const ir = fromZod(
      z.object({ shipping: address, billing: address, contact: z.url() }),
    );
    const spec = specFor(ir);
    expect(spec).not.toContain('screen.getByLabelText("Email")');
    expect(spec).toContain('const control = screen.getByLabelText("Contact");');
    expect(spec).toContain('{ target: { value: "not-a-url" } }');
    // The store-level probes address paths, so both emails keep theirs.
    expect(spec).toContain('fillAndBlurField(form, "shipping.email", "not-an-email");');
    expect(spec).toContain('fillAndBlurField(form, "billing.email", "not-an-email");');
  });

  it("with no unique label there is no format render case, and no render block to host it", () => {
    const spec = specFor(fromZod(z.object({ shipping: address, billing: address })));
    expect(spec).not.toContain("getByLabelText");
    expect(spec).not.toContain("a rejected value reaches the control's error wiring");
    expect(spec).not.toContain("@testing-library/react");
    expect(spec).not.toContain("wiring (render)");
  });

  it("a single formatted field keeps its render case", () => {
    const spec = specFor(fromZod(z.object({ email: z.email() })));
    expect(spec).toContain('const control = screen.getByLabelText("Email");');
  });
});

describe("a probe never asserts that a blind sample passes an unmodeled check", () => {
  // z.string().min(3).regex(/^ABC/): the round trip was already skipped,
  // but the bound probe stayed whole, and its second half filled "filled"
  // and asserted no error. The regex refuses "filled", so the generated
  // test failed on its own schema.
  const schema = z.object({
    code: z.string().min(3).regex(/^ABC/),
    step: z.number().min(5).multipleOf(3),
    work: z.email().regex(/@corp\.example$/),
    sku: z.string().min(2),
    personal: z.email(),
  });
  const ir = fromZod(schema);
  const plan = collectTestPlan(ir);

  it("the rejecting half stays, the accepting half goes", () => {
    expect(plan.boundChecks).toEqual([
      { path: "code", label: "Code", reason: "shorter than 3 characters", bad: '"xx"' },
      { path: "step", label: "Step", reason: "below 5", bad: "4" },
      {
        path: "sku",
        label: "Sku",
        reason: "shorter than 2 characters",
        bad: '"x"',
        good: '"filled"',
      },
    ]);
    expect(plan.formatChecks.find((check) => check.path === "work")).toEqual({
      path: "work",
      label: "Work",
      format: "email",
      bad: "not-an-email",
    });
    expect(plan.formatChecks.find((check) => check.path === "personal")?.good).toBe(
      "tim@example.com",
    );
  });

  it("every sample the plan asserts on behaves that way against the real schema", () => {
    const shape = schema.shape as Readonly<Record<string, z.ZodType>>;
    const evaluate = (source: string): unknown =>
      new Function(`return ${source};`)() as unknown;
    plan.boundChecks.forEach((check) => {
      const field = shape[check.path];
      expect(field?.safeParse(evaluate(check.bad)).success, check.path).toBe(false);
      if (check.good !== undefined) {
        expect(field?.safeParse(evaluate(check.good)).success, check.path).toBe(true);
      }
    });
    plan.formatChecks.forEach((check) => {
      const field = shape[check.path];
      expect(field?.safeParse(check.bad).success, check.path).toBe(false);
      if (check.good !== undefined) {
        expect(field?.safeParse(check.good).success, check.path).toBe(true);
      }
    });
  });

  it("the emitted probe has one fill and says why", () => {
    const spec = specFor(ir);
    const start = spec.indexOf('it("Code rejects a value shorter than 3 characters"');
    const probe = spec.slice(start, spec.indexOf("  });", start));
    expect(probe).toContain('fillAndBlurField(form, "code", "xx");');
    expect(probe.match(/fillAndBlurField/g)).toHaveLength(1);
    expect(probe).not.toContain("filled");
    expect(probe).toContain("// No passing sample");
    // A field with only modeled checks keeps both halves.
    const skuStart = spec.indexOf('it("Sku rejects a value shorter than 2 characters"');
    const skuProbe = spec.slice(skuStart, spec.indexOf("  });", skuStart));
    expect(skuProbe.match(/fillAndBlurField/g)).toHaveLength(2);
  });

  it("the browser spec does not fill such a field either", () => {
    // Same blind sample, same refusal: "fills by label and submits without
    // flagging them" typed "filled" into the regex field and then asserted
    // it was not flagged.
    expect(plan.labelFills.map((fill) => fill.label)).toEqual(["Sku", "Personal"]);
  });
});

describe("error assertions read own keys only", () => {
  // errors["toString"] reads Object.prototype.toString when the form holds
  // no error there, so `.toBeUndefined()` always failed and `.toBeDefined()`
  // passed without proving anything.
  const ir = fromZod(
    z.object({
      toString: z.string().min(2),
      constructor: z.email(),
      valueOf: z.number(),
    }),
  );
  const spec = specFor(ir);

  it("probes and the blank submit assert on the error map's own keys", () => {
    expect(spec).toContain(
      'expect(Object.keys(form.getState().errors)).toContain("toString");',
    );
    expect(spec).toContain(
      'expect(Object.keys(form.getState().errors)).not.toContain("toString");',
    );
    expect(spec).toContain('expect(Object.keys(result.errors)).toContain("valueOf");');
    expect(spec).toContain(
      'expect(Object.keys(result.errors)).toContain("constructor");',
    );
  });

  it("no assertion indexes the error map by path", () => {
    expect(spec).not.toMatch(/errors\[/);
    expect(spec).not.toContain("toBeUndefined()");
  });

  it("the async-schema spelling asserts the same way", () => {
    const asyncSpec = emitComponentSpec({
      runner: "vitest",
      formName: "ReviewForm",
      schemaImport: { name: "reviewSchema", from: "./reviewSchema", kind: "named" },
      ir,
      plan: collectTestPlan(ir),
      componentImport: "./ReviewForm",
      skipRender: false,
      asyncSchema: true,
      optionsProps: [],
    });
    expect(asyncSpec).not.toMatch(/errors\[/);
    expect(asyncSpec).toContain(
      'expect(Object.keys(form.getState().errors)).toContain("constructor");',
    );
  });
});

describe("a length bound too large to write out does not crash the plan", () => {
  // minLength: 1e9 threw "RangeError: Invalid string length" while the plan
  // built a gigabyte sample, and a negative zod bound (z.string().max(-2)
  // constructs) threw "Invalid count value: -1". Samples are capped: past
  // the cap there is no probe, and the round trip is skipped by name
  // because no value was built that satisfies the bound.
  const huge = fromJsonSchema(
    {
      type: "object",
      properties: {
        essay: { type: "string", minLength: 1_000_000_000 },
        capped: { type: "string", maxLength: 1_000_000_000 },
        rows: { type: "array", items: { type: "string" }, minItems: 1_000_000_000 },
        name: { type: "string", minLength: 2, maxLength: 40 },
      },
      required: ["essay", "capped", "rows", "name"],
    },
    { source: "huge.json", fallbackName: "huge" },
  ).ir;

  it("the plan is built, small, and keeps the ordinary probe", () => {
    const plan = collectTestPlan(huge);
    expect(plan.validValues.length).toBeLessThan(1_000);
    expect(plan.boundChecks.map((check) => check.path)).toEqual(["name"]);
    expect(plan.unsampledPaths).toEqual(["essay", "rows"]);
    // A maximum past the cap needs no long sample: "filled" satisfies it.
    expect(plan.validValues).toContain('capped: "filled"');
  });

  it("the round trip is skipped over the paths no sample satisfies", () => {
    const spec = specFor(huge);
    expect(spec).toContain(
      'it.skip("filled with valid values, submit resolves the parsed payload"',
    );
    expect(spec).toContain(
      '// Bound(s) validValues does not meet: "essay", "rows".',
    );
  });

  it("a negative bound from a zod schema is survived the same way", () => {
    const ir = fromZod(
      z.object({ never: z.string().max(-2), odd: z.string().max(-1) }),
    );
    const plan = collectTestPlan(ir);
    expect(plan.boundChecks).toEqual([]);
    expect(plan.unsampledPaths).toEqual(["never", "odd"]);
    expect(specFor(ir)).not.toContain("longer than -1 characters");
  });

  it("ordinary schemas carry no such paths and keep a live round trip", () => {
    const ir = fromZod(z.object({ name: z.string().min(2).max(40) }));
    expect(collectTestPlan(ir).unsampledPaths).toEqual([]);
    expect(specFor(ir)).toContain(
      'it("filled with valid values, submit resolves the parsed payload"',
    );
  });
});
