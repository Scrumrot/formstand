import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createForm } from "../src/core/createForm";
import { valuesEqual } from "../src/core/equality";
import { setAtPath } from "../src/core/path";
import { persistForm } from "../src/core/persist";
import {
  containerKindAt,
  emptyValueForSchema,
  fieldSchemaForIntrospection,
  isClearableSchema,
} from "../src/core/validation";

// Regression pins for the December 2026 edge-case review of the core. Each
// block names what used to happen, since most of these read as "obviously
// fine" until the one input that was not.

afterEach(() => {
  vi.restoreAllMocks();
});

const memoryStorage = () => {
  const store = new Map<string, string>();
  return {
    store,
    storage: {
      getItem: (key: string): string | null => store.get(key) ?? null,
      setItem: (key: string, value: string): void => {
        store.set(key, value);
      },
      removeItem: (key: string): void => {
        store.delete(key);
      },
    },
  };
};

describe("a write setAtPath refuses, below a container that is not there yet", () => {
  // The refusal was noticed only where a container already existed. Through
  // an absent one the spine was built anyway, holding undefined where the
  // refused value would have gone, right after "value left unchanged".
  it("builds nothing for an index over the cap", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const before = {};
    expect(setAtPath(before, "a.b.999999999", "x")).toBe(before);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("builds nothing for a string key into what the schema says is an array", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const before = {};
    const kindAt = (prefix: string) => (prefix === "arr" ? "array" : null);
    expect(setAtPath(before, "arr.foo", "x", kindAt)).toBe(before);
  });

  it("leaves a form's values, and their identity, as they were", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const form = createForm(
      z.object({ a: z.object({ b: z.array(z.string()) }).optional() }),
      { initialValues: {} },
    );
    const before = form.getState().values;
    const seen = vi.fn();
    form.subscribe(seen);
    form.setValue("a.b.999999999" as never, "x" as never);
    expect(form.getState().values).toBe(before);
    expect(seen).not.toHaveBeenCalled();
  });

  it("still writes an undefined that is asked for", () => {
    expect(setAtPath({}, "a.b", undefined)).toEqual({ a: { b: undefined } });
    expect(Object.hasOwn(setAtPath({}, "a", undefined), "a")).toBe(true);
  });
});

describe("a key every object inherits, in a path setAtPath writes", () => {
  // The slot was read with a plain member access, so "__proto__" on an
  // object that has no such key of its own read Object.prototype, a plain
  // object, and the write went INTO a copy of it where an array belonged.
  it("creates the container the next segment asks for", () => {
    const written = setAtPath({}, "__proto__.0", "hi");
    const slot = Object.getOwnPropertyDescriptor(written, "__proto__")?.value;
    expect(slot).toEqual(["hi"]);
    expect(Object.getPrototypeOf(written)).toBe(Object.prototype);
  });

  it("writes into the key where the object does own it", () => {
    const before = JSON.parse('{"__proto__":{"kept":1}}') as object;
    const written = setAtPath(before, "__proto__.added", 2);
    expect(Object.getOwnPropertyDescriptor(written, "__proto__")?.value).toEqual({
      kept: 1,
      added: 2,
    });
  });
});

describe("valuesEqual over an array with holes", () => {
  // Array.prototype.every skips a hole, so an empty array of the right
  // length equalled anything, and only from one side.
  it("compares every slot, and the same from both sides", () => {
    const holes = new Array<number>(3);
    expect(valuesEqual(holes, [1, 2, 3])).toBe(false);
    expect(valuesEqual([1, 2, 3], holes)).toBe(false);
  });

  it("reads a hole as the undefined it reads as", () => {
    expect(valuesEqual(new Array(2), [undefined, undefined])).toBe(true);
    expect(valuesEqual([undefined, undefined], new Array(2))).toBe(true);
  });
});

// One row type for every table: left to inference, a table takes the first
// row's schema type and refuses the rest.
type Row = readonly [string, z.ZodType];

// zod's own types refuse a pipe whose far side takes a different blank from
// the near one, so such a schema exists only in JavaScript or behind a cast.
// The helpers read schemas at run time, where it is still a schema.
const pipeTo = (from: z.ZodType, to: z.ZodType): z.ZodType =>
  from.pipe(to as never);

describe("whether a field takes the blank it would be given", () => {
  // The question asked along a pipe was "does each side take SOME blank",
  // so a null that the input side takes and the far side does not was
  // written on clear, and refused at parse.
  it.each<Row>([
    ["null in, undefined on", pipeTo(z.string().nullable(), z.string().optional())],
    ["undefined in, null on", pipeTo(z.string().optional(), z.string().nullable())],
  ])("is no where the far side of a pipe takes the other one: %s", (_, schema) => {
    expect(isClearableSchema(schema)).toBe(false);
    expect(schema.safeParse(emptyValueForSchema(schema)).success).toBe(false);
  });

  it.each<Row>([
    ["null both sides", z.string().nullable().pipe(z.string().nullable())],
    ["undefined both sides", z.string().optional().pipe(z.string().optional())],
    ["null in, nullish on", pipeTo(z.string().nullable(), z.string().nullish())],
    ["undefined in, nullish on", pipeTo(z.string().optional(), z.string().nullish())],
    ["undefined in, a default on", z.string().optional().pipe(z.string().default("x"))],
  ])("is yes where it takes the same one: %s", (_, schema) => {
    expect(isClearableSchema(schema)).toBe(true);
    expect(schema.safeParse(emptyValueForSchema(schema)).success).toBe(true);
  });

  // What every clearable schema promises, over the shapes the helpers read.
  it.each<Row>([
    ["optional", z.string().optional()],
    ["nullable", z.string().nullable()],
    ["nullish", z.string().nullish()],
    ["optional, then nullable", z.string().optional().nullable()],
    ["default", z.string().default("x")],
    ["nullable default", z.string().nullable().default("x")],
    ["default, then nullable", z.string().default("x").nullable()],
    ["prefault", z.string().prefault("x")],
    ["readonly", z.string().nullable().readonly()],
    ["catch", z.string().optional().catch("x")],
    ["transform", z.string().nullable().transform((s) => s ?? "")],
  ])("is yes only for a blank the schema then parses: %s", (_, schema) => {
    expect(isClearableSchema(schema)).toBe(true);
    expect(schema.safeParse(emptyValueForSchema(schema)).success).toBe(true);
  });
});

describe("the blank of a nullable field that wraps a preprocess", () => {
  // 0.26.5 read through the preprocess here as well, so the optional behind
  // it answered undefined where the nullable in front of it had already
  // said null. The undefined goes to the function; the null never does.
  const trims = z.preprocess((s) => (s as string).trim(), z.string().optional()).nullable();

  it("is the null the wrapper takes without running the function", () => {
    expect(emptyValueForSchema(trims)).toBe(null);
    expect(isClearableSchema(trims)).toBe(true);
    expect(trims.safeParse(emptyValueForSchema(trims))).toEqual({
      success: true,
      data: null,
    });
  });

  it("is still read through a preprocess that nothing in front of answers for", () => {
    const handedOn = (value: unknown): unknown => (value === "" ? null : value);
    expect(emptyValueForSchema(z.preprocess(handedOn, z.number().nullable()))).toBe(null);
    expect(emptyValueForSchema(z.preprocess(handedOn, z.number().optional()))).toBe(undefined);
    expect(emptyValueForSchema(z.preprocess(handedOn, z.number()).nullable())).toBe(null);
  });
});

describe("an object schema whose keys are digits", () => {
  // parsePath reads "0" as the number 0, and two of the schema walks only
  // looked a STRING segment up in an object's shape, so a key such as "2025"
  // was no key at all to them.
  const schema = z.object({
    "0": z.number().nullable(),
    "1": z.record(z.string(), z.string()).optional(),
  });

  it("is introspected at such a key", () => {
    const at = fieldSchemaForIntrospection(schema, "0");
    expect(at).not.toBeNull();
    expect(emptyValueForSchema(at as z.ZodType)).toBe(null);
    expect(isClearableSchema(at as z.ZodType)).toBe(true);
  });

  it("says what container sits under such a key", () => {
    expect(containerKindAt(schema)("1")).toBe("record");
  });

  it("creates the record the schema states, not an array", () => {
    const form = createForm(schema, { initialValues: { "0": 1 } });
    form.setValue("1.0" as never, "hi" as never);
    expect(form.getState().values).toEqual({ "0": 1, "1": { "0": "hi" } });
    expect(schema.safeParse(form.getState().values).success).toBe(true);
  });
});

describe("dirtyFields over a key every object inherits", () => {
  // The initial side was read with a plain member access, so a value under
  // "__proto__" was compared with Object.prototype, found equal to it, and
  // the change was reported at the root.
  it("names the key that changed", () => {
    const form = createForm(z.record(z.string(), z.unknown()), {
      initialValues: {},
    });
    form.setValue("__proto__" as never, {} as never);
    expect(form.dirtyFields()).toEqual(["__proto__"]);
  });
});

describe("a persisted draft with a key every object inherits", () => {
  // The initial values were read with a plain member access, so a draft's
  // "constructor" string was compared with the Object function and the whole
  // draft thrown away as a shape conflict.
  it("is restored", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const schema = z.object({
      constructor: z.string().optional(),
      toString: z.string().optional(),
      name: z.string(),
    });
    const { storage } = memoryStorage();
    // Cast: to TypeScript an object literal already has a `constructor`, the
    // Function it inherits, which is the very confusion under test.
    const blank = { name: "" } as z.input<typeof schema>;
    const first = createForm(schema, { initialValues: blank });
    const writer = persistForm(first, { key: "draft", storage, debounceMs: 0 });
    first.setValue("name", "Ann");
    first.setValue("constructor" as never, "Acme" as never);
    first.setValue("toString" as never, "hello" as never);
    writer.flush();
    writer.dispose();

    const second = createForm(schema, { initialValues: blank });
    const reader = persistForm(second, { key: "draft", storage, debounceMs: 0 });
    expect(second.getState().values).toEqual({
      name: "Ann",
      constructor: "Acme",
      toString: "hello",
    });
    expect(warn).not.toHaveBeenCalled();
    reader.dispose();
  });
});
