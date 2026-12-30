import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  isAsyncRequiredError,
  validateSync,
  wordsForUnreadable,
} from "../src/core/validation";
import { isZod, type ZodKind } from "../src/core/zodKinds";

// isZod stands in for `instanceof` so that the library does not import zod at
// run time. It has to give instanceof's answer for every class, the ones that
// share a def.type with another included (exactOptional, xor, codec).

const text = z.string();
const row = z.object({ a: text });
const same = { encode: (v: string) => v, decode: (v: string) => v };

const samples: Readonly<Record<string, z.ZodType>> = {
  any: z.any(),
  array: z.array(text),
  bigint: z.bigint(),
  boolean: z.boolean(),
  branded: text.brand<"b">(),
  catch: text.catch("a"),
  codec: z.codec(text, text, same),
  "coerced number": z.coerce.number(),
  custom: z.custom(() => true),
  date: z.date(),
  default: text.default("a"),
  "discriminated union": z.discriminatedUnion("k", [
    z.object({ k: z.literal("a") }),
  ]),
  email: z.email(),
  enum: z.enum(["a"]),
  "exact optional": z.exactOptional(text),
  file: z.file(),
  int: z.int(),
  intersection: z.intersection(row, row),
  lazy: z.lazy(() => text),
  literal: z.literal("a"),
  map: z.map(text, text),
  nan: z.nan(),
  never: z.never(),
  nonoptional: text.optional().nonoptional(),
  null: z.null(),
  nullable: text.nullable(),
  nullish: text.nullish(),
  number: z.number(),
  object: row,
  optional: text.optional(),
  pipe: text.pipe(text),
  prefault: text.prefault("a"),
  preprocess: z.preprocess((v) => v, text),
  readonly: text.readonly(),
  record: z.record(text, text),
  refined: row.refine(() => true),
  set: z.set(text),
  stringbool: z.stringbool(),
  symbol: z.symbol(),
  "template literal": z.templateLiteral(["a", text]),
  transform: z.transform((v) => v),
  transformed: text.transform((v) => v),
  tuple: z.tuple([text]),
  undefined: z.undefined(),
  union: z.union([text, row]),
  unknown: z.unknown(),
  void: z.void(),
  xor: z.xor([text, row]),
};

// Exhaustive by type: a kind added to the library without a class here does
// not compile.
const classes: Readonly<Record<ZodKind, unknown>> = {
  ZodAny: z.ZodAny,
  ZodArray: z.ZodArray,
  ZodBigInt: z.ZodBigInt,
  ZodBoolean: z.ZodBoolean,
  ZodCatch: z.ZodCatch,
  ZodCodec: z.ZodCodec,
  ZodCustom: z.ZodCustom,
  ZodDate: z.ZodDate,
  ZodDefault: z.ZodDefault,
  ZodDiscriminatedUnion: z.ZodDiscriminatedUnion,
  ZodEnum: z.ZodEnum,
  ZodFile: z.ZodFile,
  ZodIntersection: z.ZodIntersection,
  ZodLazy: z.ZodLazy,
  ZodLiteral: z.ZodLiteral,
  ZodMap: z.ZodMap,
  ZodNaN: z.ZodNaN,
  ZodNever: z.ZodNever,
  ZodNonOptional: z.ZodNonOptional,
  ZodNull: z.ZodNull,
  ZodNullable: z.ZodNullable,
  ZodNumber: z.ZodNumber,
  ZodObject: z.ZodObject,
  ZodOptional: z.ZodOptional,
  ZodPipe: z.ZodPipe,
  ZodPrefault: z.ZodPrefault,
  ZodReadonly: z.ZodReadonly,
  ZodRecord: z.ZodRecord,
  ZodSet: z.ZodSet,
  ZodString: z.ZodString,
  ZodSymbol: z.ZodSymbol,
  ZodTemplateLiteral: z.ZodTemplateLiteral,
  ZodTransform: z.ZodTransform,
  ZodTuple: z.ZodTuple,
  ZodUndefined: z.ZodUndefined,
  ZodUnion: z.ZodUnion,
  ZodUnknown: z.ZodUnknown,
  ZodVoid: z.ZodVoid,
};
const kinds = Object.keys(classes) as readonly ZodKind[];
const isInstance = (s: unknown, kind: ZodKind): boolean =>
  s instanceof (classes[kind] as new () => unknown);

describe("isZod", () => {
  it.each(Object.entries(samples))("answers like instanceof for %s", (_, s) => {
    expect(kinds.filter((kind) => isZod(s, kind))).toEqual(
      kinds.filter((kind) => isInstance(s, kind)),
    );
  });

  it("is exercised on every kind the library asks about", () => {
    const all = Object.values(samples);
    expect(
      kinds.filter((kind) => !all.some((s) => isInstance(s, kind))),
    ).toEqual([]);
  });

  it("is false for no schema at all", () => {
    expect(isZod(null, "ZodObject")).toBe(false);
    expect(isZod(undefined, "ZodObject")).toBe(false);
  });
});

describe("what zod used to be imported for", () => {
  afterEach(() => {
    z.config(z.locales.en());
  });

  it("knows zod's own async error by its message", () => {
    const schema = text.refine(async () => true);
    const thrown = (() => {
      try {
        return validateSync(schema, "a");
      } catch (e) {
        return e;
      }
    })();
    expect(isAsyncRequiredError(thrown)).toBe(true);
    expect(isAsyncRequiredError(new Error("network down"))).toBe(false);
  });

  // The field takes any text, so it has nothing to say about "24O0", and the
  // words are zod's generic ones, not the author's rule on the form.
  it("words unreadable text in the configured locale", () => {
    const schema = z.object({ a: text }).refine(() => true, "form rule");
    const words = () => wordsForUnreadable(schema, "a", { a: "" }, "24O0");
    expect(words()).toEqual(["Invalid input"]);
    z.config(z.locales.de());
    expect(words()).toEqual(["Ungültige Eingabe"]);
  });
});

// One value import undoes the saving for every app, and nothing else fails.
describe("the library source", () => {
  const files = readdirSync("src", { recursive: true, encoding: "utf8" })
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => join("src", name));

  it("imports zod for its types only", () => {
    expect(files.length).toBeGreaterThan(30);
    expect(
      files.filter((file) =>
        /^(?:import|export)(?! type\b)[^;]*?from "zod/m.test(
          readFileSync(file, "utf8"),
        ),
      ),
    ).toEqual([]);
  });
});
