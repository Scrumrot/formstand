import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createForm } from "../../src/core/createForm";
import { blankNeedsCast, emitInitialValues } from "../src/codegen";
import { fromZod } from "../src/fromZod";
import { collectTestPlan } from "../src/testCases";
import { freshTmpDir } from "./helpers";
import {
  ALL_KITS,
  type ReviewCase,
  emitModule,
  emitSingle,
  kitDiagnostics,
} from "./review-2026-12.helpers";
import {
  Status,
  defaultedTsEnumSchema,
  optionalTuplesSchema,
} from "./fixtures/review202612Schemas";

// December 2026 review, initial values: a seed the checked annotation
// rejects (a TS enum's default), and a seed the schema rejects (a phantom
// tuple under an optional or nullable field).

const defaultedTsEnum: ReviewCase = {
  schemaName: "defaultedTsEnumSchema",
  schema: defaultedTsEnumSchema,
};
const optionalTuples: ReviewCase = {
  schemaName: "optionalTuplesSchema",
  schema: optionalTuplesSchema,
};

describe.each(ALL_KITS)("initial values compile (%s)", (kit) => {
  const dir = freshTmpDir(`review-2026-12-initial-${kit}`);
  const enumSingle = emitSingle(kit, defaultedTsEnum, dir);
  const enumModule = emitModule(kit, defaultedTsEnum, dir);
  const tupleSingle = emitSingle(kit, optionalTuples, dir);
  const tupleModule = emitModule(kit, optionalTuples, dir);

  // C1. `role: z.enum(Role).default(Role.Admin)` emitted
  //   const initialValues: FormValues = { role: "admin", };
  // and z.input there is the enum TYPE: TS2322 "Type '"admin"' is not
  // assignable to type 'Role | undefined'", in every backend and in the
  // module layout's hooks.ts.
  //
  // F. The tuple controls bind `coords.0` under a parent that now starts
  // undefined (or null): this is the proof they still compile everywhere.
  it("defaulted TS enum and optional tuple outputs typecheck in both layouts", () => {
    expect(
      kitDiagnostics(
        kit,
        [
          enumSingle.file,
          ...enumModule.written,
          tupleSingle.file,
          ...tupleModule.written,
        ],
        dir,
      ),
    ).toEqual([]);
  });

  it("the TS enum default keeps its value and takes the cast", () => {
    [enumSingle.code, enumModule.content("hooks.ts")].forEach((source) => {
      expect(source).toContain('role: "admin",');
      expect(source).toContain('legacy: "user",');
      expect(source).toMatch(/const initialValues = \{[^;]*\} as unknown as \w+;/);
      expect(source).not.toContain("const initialValues:");
    });
  });

  it("an optional tuple starts undefined, a nullable one null, a required one filled", () => {
    [tupleSingle.code, tupleModule.content("hooks.ts")].forEach((source) => {
      expect(source).toContain("coords: undefined,");
      expect(source).toContain("pair: null,");
      expect(source).toContain('fixed: ["", ""],');
    });
  });
});

describe("TS enum defaults: what the walker can and cannot see", () => {
  it("a default on a string-literal enum still gets the checked annotation", () => {
    const ir = fromZod(z.object({ size: z.enum(["s", "m"]).default("m") }));
    expect(blankNeedsCast(ir)).toBe(false);
    expect(emitInitialValues(ir)).toContain('size: "m",');
  });

  it("a default on a TS enum forces the cast", () => {
    expect(blankNeedsCast(fromZod(defaultedTsEnumSchema))).toBe(true);
  });

  // C2, a documented limit (docs/documentation/cli/reference.md, "How
  // unsupported shapes degrade"). When every member's name equals its
  // value, zod holds the same entries object for `z.enum(Status)` as for
  // `z.enum(["Active", "Pending"])`, so the walker cannot mark the enum and
  // the plain single-file layout still types its options (and a default)
  // against the enum type. This pins the reason no emitter-side fix exists:
  // the two schemas give one IR.
  it("a TS enum whose member names equal their values is indistinguishable from a string enum", () => {
    const fromTsEnum = fromZod(z.object({ status: z.enum(Status) }));
    const fromLiterals = fromZod(
      z.object({ status: z.enum(["Active", "Pending"]) }),
    );
    expect(fromTsEnum).toEqual(fromLiterals);
  });
});

describe("optional and nullable tuples seed no phantom value", () => {
  const ir = fromZod(optionalTuplesSchema);

  // F. The old seeds: `coords: ["", undefined]` and `pair: ["", ""]`.
  it("the blank draft is checked, not cast, and parses", () => {
    expect(blankNeedsCast(ir)).toBe(false);
    const blank = { coords: undefined, pair: null, fixed: ["", ""] };
    expect(optionalTuplesSchema.safeParse(blank).success).toBe(true);
    // What used to be seeded fails on the optional field.
    expect(
      optionalTuplesSchema.safeParse({ ...blank, coords: ["", undefined] })
        .success,
    ).toBe(false);
  });

  it("a required tuple with a required number still forces the cast", () => {
    expect(
      blankNeedsCast(fromZod(z.object({ at: z.tuple([z.string(), z.number()]) }))),
    ).toBe(true);
    expect(
      blankNeedsCast(
        fromZod(z.object({ at: z.tuple([z.string(), z.number()]).optional() })),
      ),
    ).toBe(false);
  });

  // The controls bind `coords.0` and `pair.1` while the parent is still
  // undefined or null. The library reads the container kind from the
  // schema, so the first write creates an ARRAY (not a record keyed "0"),
  // which is what the tuple schema then validates.
  it("the library creates the array on the first write under an empty parent", () => {
    const form = createForm(optionalTuplesSchema, {
      initialValues: { coords: undefined, pair: null, fixed: ["", ""] },
    });
    form.setValue("coords.0", "x");
    form.setValue("pair.1", "y");
    const { coords, pair } = form.getState().values;
    expect(Array.isArray(coords)).toBe(true);
    expect(coords?.[0]).toBe("x");
    expect(Array.isArray(pair)).toBe(true);
    expect(pair?.[1]).toBe("y");
    form.setValue("coords.1", 2);
    form.setValue("pair.0", "z");
    expect(
      optionalTuplesSchema.safeParse(form.getState().values).success,
    ).toBe(true);
  });

  // The generated tests' blank-submit plan lists the paths that must show
  // an error on a blank submit. Tuples contribute none (required or not),
  // so starting the optional ones empty leaves the plan as it was.
  it("the blank-submit plan expects no error under a tuple", () => {
    const plan = collectTestPlan(ir);
    expect(plan.requiredPaths).toEqual([]);
    expect(plan.arrayMinPaths).toEqual([]);
  });
});
