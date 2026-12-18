import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { emitZodSchema } from "../src/codegen";
import { fromType } from "../src/fromType";
import type { FieldSpec } from "../src/ir";
import { freshTmpDir } from "./helpers";

// The December 2026 review, type walker: built-in library classes expanded
// into their members, symbol-named members leaking a checker-internal id as
// a schema key, a tuple's rest element dropped without a TODO, and a
// recursive discriminated union that only the depth budget stopped.

const dir = freshTmpDir("review-2026-12-fromType");

const writeTypes = (name: string, lines: readonly string[]): string => {
  const file = path.join(dir, `${name}.ts`);
  fs.writeFileSync(file, [...lines, ""].join("\n"), "utf8");
  return file;
};

const fieldSpec = (ir: FieldSpec, name: string): FieldSpec => {
  if (ir.kind !== "object") throw new Error("expected object root");
  const field = ir.fields.find((candidate) => candidate.name === name);
  if (field === undefined) throw new Error(`no field "${name}"`);
  return field.spec;
};

const fieldNames = (spec: FieldSpec): readonly string[] => {
  if (spec.kind !== "object") throw new Error(`expected object, got ${spec.kind}`);
  return spec.fields.map((field) => field.name);
};

const countNodes = (spec: FieldSpec): number => {
  switch (spec.kind) {
    case "object":
      return 1 + spec.fields.reduce((n, f) => n + countNodes(f.spec), 0);
    case "array":
      return 1 + countNodes(spec.item);
    case "tuple":
      return 1 + spec.elements.reduce((n, el) => n + countNodes(el), 0);
    case "union":
      return (
        1 +
        spec.variants.reduce(
          (n, v) => n + v.fields.reduce((m, f) => m + countNodes(f.spec), 0),
          0,
        )
      );
    default:
      return 1;
  }
};

// Every key in the IR, at any depth.
const allNames = (spec: FieldSpec): readonly string[] => {
  switch (spec.kind) {
    case "object":
      return spec.fields.flatMap((f) => [f.name, ...allNames(f.spec)]);
    case "array":
      return allNames(spec.item);
    case "tuple":
      return spec.elements.flatMap(allNames);
    case "union":
      return spec.variants.flatMap((v) =>
        v.fields.flatMap((f) => [f.name, ...allNames(f.spec)]),
      );
    default:
      return [];
  }
};

describe("built-in library classes are not walked into their members", () => {
  // Only Date and the global Function were named. Every other class the
  // default library declares fell to the object branch and was expanded:
  // RegExp became a section of 18 fields (source, flags, lastIndex, ...),
  // Set<string> 11, Map 12, File 10, Uint8Array 34, URL 14, Blob 7,
  // Promise 4, Error 4, none of which is a form.
  const file = writeTypes("library", [
    "export type Library = {",
    "  pattern: RegExp;",
    "  tags: Set<string>;",
    "  lookup: Map<string, number>;",
    "  upload: File;",
    "  bytes: Uint8Array;",
    "  link: URL;",
    "  blob: Blob;",
    "  later: Promise<string>;",
    "  failure: Error;",
    "  boxed: String;",
    "  maybe?: RegExp | null;",
    "  when: Date;",
    "};",
  ]);
  const { ir } = fromType(file, "Library");

  it.each([
    ["pattern", "RegExp"],
    ["tags", "Set<string>"],
    ["lookup", "Map<string, number>"],
    ["upload", "File"],
    ["link", "URL"],
    ["blob", "Blob"],
    ["later", "Promise<string>"],
    ["failure", "Error"],
    ["boxed", "String"],
  ])("%s degrades to a text field with a TODO naming %s", (name, typeText) => {
    const spec = fieldSpec(ir, name);
    expect(spec.kind).toBe("string");
    expect(spec.todo).toBe(
      `built-in library type "${typeText}" is not supported; defaulted to string`,
    );
  });

  it("a typed array degrades the same way, whatever its type argument prints as", () => {
    const spec = fieldSpec(ir, "bytes");
    expect(spec.kind).toBe("string");
    expect(spec.todo).toMatch(/^built-in library type "Uint8Array/);
  });

  it("the wrappers around a library type keep their flags", () => {
    const maybe = fieldSpec(ir, "maybe");
    expect(maybe.kind).toBe("string");
    expect(maybe.optional).toBe(true);
    expect(maybe.nullable).toBe(true);
    expect(maybe.todo).toContain('"RegExp"');
  });

  it("Date is still a date, and the whole type is one node per member", () => {
    expect(fieldSpec(ir, "when").kind).toBe("date");
    expect(fieldSpec(ir, "when").todo).toBeUndefined();
    expect(countNodes(ir)).toBe(13);
  });
});

describe("types whose declaration sits in a library file but that are shapes still walk", () => {
  // The library check must not catch the utility types: Partial, Pick, Omit
  // and Record are declared in lib.es5.d.ts too, and an array is a
  // reference to the library's Array interface.
  const file = writeTypes("shapes", [
    "export interface User { id: string; name: string; age: number }",
    "type Literal = { street: string; zip: string };",
    "class Point { x = 0; y = 0 }",
    "interface WithBase extends User { role: string }",
    "export type Shapes = {",
    "  user: User;",
    "  literal: Literal;",
    "  partial: Partial<User>;",
    "  picked: Pick<User, 'id' | 'name'>;",
    "  omitted: Omit<User, 'age'>;",
    "  required: Required<Partial<User>>;",
    "  readonlyUser: Readonly<User>;",
    "  keyed: Record<'a' | 'b', number>;",
    "  open: Record<string, number>;",
    "  list: string[];",
    "  generic: Array<number>;",
    "  frozen: ReadonlyArray<User>;",
    "  point: Point;",
    "  extended: WithBase;",
    "  both: User & Literal;",
    "};",
  ]);
  const { ir } = fromType(file, "Shapes");

  it("interfaces, type literals, classes and intersections walk to their members", () => {
    expect(fieldNames(fieldSpec(ir, "user"))).toEqual(["id", "name", "age"]);
    expect(fieldNames(fieldSpec(ir, "literal"))).toEqual(["street", "zip"]);
    expect(fieldNames(fieldSpec(ir, "point"))).toEqual(["x", "y"]);
    expect(fieldNames(fieldSpec(ir, "extended"))).toEqual([
      "role",
      "id",
      "name",
      "age",
    ]);
    expect(fieldNames(fieldSpec(ir, "both"))).toEqual([
      "id",
      "name",
      "age",
      "street",
      "zip",
    ]);
  });

  it("mapped and utility types walk to the members they compute", () => {
    const partial = fieldSpec(ir, "partial");
    expect(fieldNames(partial)).toEqual(["id", "name", "age"]);
    if (partial.kind !== "object") throw new Error("expected object");
    expect(partial.fields.every((field) => field.spec.optional)).toBe(true);
    expect(fieldNames(fieldSpec(ir, "picked"))).toEqual(["id", "name"]);
    expect(fieldNames(fieldSpec(ir, "omitted"))).toEqual(["id", "name"]);
    expect(fieldNames(fieldSpec(ir, "required"))).toEqual(["id", "name", "age"]);
    expect(fieldNames(fieldSpec(ir, "readonlyUser"))).toEqual([
      "id",
      "name",
      "age",
    ]);
    expect(fieldNames(fieldSpec(ir, "keyed"))).toEqual(["a", "b"]);
  });

  it("a record keeps its own TODO, and arrays stay arrays", () => {
    expect(fieldSpec(ir, "open").todo).toContain("record type");
    expect(fieldSpec(ir, "list").kind).toBe("array");
    expect(fieldSpec(ir, "generic").kind).toBe("array");
    const frozen = fieldSpec(ir, "frozen");
    expect(frozen.kind).toBe("array");
    if (frozen.kind !== "array") throw new Error("expected array");
    expect(fieldNames(frozen.item)).toEqual(["id", "name", "age"]);
  });

  it("nothing in the whole type degraded as a library type", () => {
    expect(JSON.stringify(ir)).not.toContain("built-in library type");
  });

  it("a library interface that is only a data shape still walks to its members", () => {
    // Intl.NumberFormatOptions and RequestInit are declared in library
    // files too, but as plain option bags with no constructor behind them:
    // they are shapes a form can edit, and they walked before. Only a
    // library type that is also a VALUE (a class, or an interface paired
    // with a `declare var`) is refused.
    const optionsFile = writeTypes("optionBags", [
      "export type Bags = {",
      "  format: Intl.NumberFormatOptions;",
      "  position: PositionOptions;",
      "};",
    ]);
    const bags = fromType(optionsFile, "Bags").ir;
    expect(JSON.stringify(bags)).not.toContain("built-in library type");
    expect(fieldNames(fieldSpec(bags, "format"))).toContain("currency");
    expect(fieldNames(fieldSpec(bags, "position"))).toEqual([
      "enableHighAccuracy",
      "maximumAge",
      "timeout",
    ]);
  });
});

describe("symbol-named members never become schema keys", () => {
  // The checker names a well-known-symbol member "__@iterator@624": the
  // number is an internal id that changes between TypeScript versions, so
  // the generated schema carried a key no value can have and no two
  // installs agreed on.
  const file = writeTypes("symbols", [
    "export interface Bag {",
    "  name: string;",
    "  [Symbol.iterator](): Iterator<string>;",
    "  readonly [Symbol.toStringTag]: string;",
    "}",
    "export interface Merged extends Bag { extra: number }",
    "export type Crossed = Bag & { more: boolean };",
  ]);

  it("an interface keeps its string-named members only", () => {
    const { ir } = fromType(file, "Bag");
    expect(fieldNames(ir)).toEqual(["name"]);
    expect(emitZodSchema(ir, "bagSchema")).not.toContain("__@");
  });

  it("inherited and intersected symbol members are dropped too", () => {
    expect(fieldNames(fromType(file, "Merged").ir)).toEqual(["extra", "name"]);
    expect(fieldNames(fromType(file, "Crossed").ir)).toEqual(["name", "more"]);
  });

  it("a type with nothing but symbol members is named, not an empty section", () => {
    // Dropping the members must not leave z.object({}) with no trace:
    // Iterable<string> has one member, [Symbol.iterator].
    const onlySymbols = writeTypes("onlySymbols", [
      "export type Holder = { items: Iterable<string>; own: { [Symbol.toStringTag]: string } };",
    ]);
    const { ir } = fromType(onlySymbols, "Holder");
    ["items", "own"].forEach((name) => {
      const spec = fieldSpec(ir, name);
      expect(spec.kind, name).toBe("string");
      expect(spec.todo, name).toContain("has only symbol-keyed members");
    });
    expect(emitZodSchema(ir, "holderSchema")).not.toContain("z.object({})");
  });
});

describe("a tuple's rest element is flagged, not silently dropped", () => {
  // [string, ...number[]] and [...string[], number] both walked to
  // z.tuple([z.string(), z.number()]) with no TODO: the rest element read
  // as one more fixed position, so the schema refused the values the type
  // allows. Zod mode already keeps the fixed positions and stamps a TODO.
  const file = writeTypes("tuples", [
    "export type Tuples = {",
    "  trailing: [string, ...number[]];",
    "  leading: [...string[], number];",
    "  middle: [boolean, ...string[], number];",
    "  optionalTail: [string, number?];",
    "  fixed: [number, string];",
    "};",
  ]);
  const { ir } = fromType(file, "Tuples");
  const elementKinds = (name: string): readonly string[] => {
    const spec = fieldSpec(ir, name);
    if (spec.kind !== "tuple") throw new Error(`expected tuple, got ${spec.kind}`);
    return spec.elements.map((element) => element.kind);
  };
  const REST_TODO = "tuple rest element is not generated; bind it by hand";

  it("the fixed positions stay and the tuple carries the zod walker's TODO", () => {
    expect(elementKinds("trailing")).toEqual(["string"]);
    expect(fieldSpec(ir, "trailing").todo).toBe(REST_TODO);
    expect(elementKinds("leading")).toEqual(["number"]);
    expect(fieldSpec(ir, "leading").todo).toBe(REST_TODO);
    expect(elementKinds("middle")).toEqual(["boolean", "number"]);
    expect(fieldSpec(ir, "middle").todo).toBe(REST_TODO);
  });

  it("an optional element and a plain tuple are untouched", () => {
    expect(elementKinds("optionalTail")).toEqual(["string", "number"]);
    expect(fieldSpec(ir, "optionalTail").todo).toBeUndefined();
    const optionalTail = fieldSpec(ir, "optionalTail");
    if (optionalTail.kind !== "tuple") throw new Error("expected tuple");
    expect(optionalTail.elements[1]?.optional).toBe(true);
    expect(elementKinds("fixed")).toEqual(["number", "string"]);
    expect(fieldSpec(ir, "fixed").todo).toBeUndefined();
  });
});

describe("a recursive discriminated union is cut at the repeat", () => {
  // discriminatedUnionSpec added each branch to the path's seen-set and
  // never looked at it, so `left: Expr` inside the "bin" branch entered the
  // union again, to the depth budget: 3071 IR nodes and a 687 KB schema
  // file for a two-branch type.
  const file = writeTypes("recursiveUnion", [
    "export type Expr =",
    '  | { kind: "bin"; left: Expr; right: Expr }',
    '  | { kind: "lit"; n: number };',
    "export type Holder = { expr: Expr };",
    "export type OptionalExpr =",
    '  | { kind: "neg"; inner?: OptionalExpr }',
    '  | { kind: "num"; n: number };',
    "export type OptionalHolder = { expr: OptionalExpr };",
    "export type Tree = { left?: Tree; right?: Tree; v: number };",
    'type Payment = { method: "card"; number: string } | { method: "bank"; iban: string };',
    "export type Twice = { first: Payment; second: Payment; maybe?: Payment };",
  ]);

  it("the union expands once and its self-references degrade with a TODO", () => {
    const { ir } = fromType(file, "Holder");
    expect(countNodes(ir)).toBe(5);
    const expr = fieldSpec(ir, "expr");
    if (expr.kind !== "union") throw new Error(`expected union, got ${expr.kind}`);
    expect(expr.variants.map((variant) => variant.tag)).toEqual(["bin", "lit"]);
    const left = expr.variants[0]?.fields.find((field) => field.name === "left");
    expect(left?.spec.kind).toBe("string");
    expect(left?.spec.todo).toBe('recursive type "Expr"; defaulted to string');
  });

  it("a self-reference through an optional member is cut too", () => {
    // `inner?: OptionalExpr` is the union PLUS undefined, a different type
    // object than the union itself, so the repeat is caught by its members.
    const { ir } = fromType(file, "OptionalHolder");
    expect(countNodes(ir)).toBeLessThan(6);
    const expr = fieldSpec(ir, "expr");
    if (expr.kind !== "union") throw new Error(`expected union, got ${expr.kind}`);
    const inner = expr.variants[0]?.fields.find((field) => field.name === "inner");
    expect(inner?.spec.todo).toContain("recursive type");
    expect(inner?.spec.optional).toBe(true);
  });

  it("the plain recursive object keeps its four nodes", () => {
    expect(countNodes(fromType(file, "Tree").ir)).toBe(4);
  });

  it("a union that does not recurse expands at every site that uses it", () => {
    // The seen-set is per path: two sibling fields of one union type are
    // not a repeat.
    const { ir } = fromType(file, "Twice");
    expect(JSON.stringify(ir)).not.toContain("recursive type");
    ["first", "second", "maybe"].forEach((name) => {
      const spec = fieldSpec(ir, name);
      if (spec.kind !== "union") throw new Error(`expected union, got ${spec.kind}`);
      expect(spec.variants.map((variant) => variant.tag)).toEqual(["card", "bank"]);
      expect(spec.variants.map((v) => v.fields.map((f) => f.name))).toEqual([
        ["number"],
        ["iban"],
      ]);
    });
    expect(fieldSpec(ir, "maybe").optional).toBe(true);
    expect(allNames(ir)).not.toContain("__@");
  });
});
