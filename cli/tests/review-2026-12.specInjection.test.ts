import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli";
import { fromJsonSchema } from "../src/fromJsonSchema";
import { collectTestPlan } from "../src/testCases";
import { emitComponentSpec, emitPlaywrightSpec } from "../src/testsEmit";
import { captureStderr, freshTmpDir } from "./helpers";

// Security, the generated spec (--tests): schema text reached `//` comments
// in the emitted .test.tsx unsanitized. A JSON Schema `format` is copied
// into the "Check(s) the generator does not model" comment as written, so
// "custom\nexport const INJECTED = true; //" ended the comment and the rest
// became a top-level statement that ran in the user's test runner. A
// property NAME carrying U+2028 did the same through the quoted path:
// JSON.stringify leaves U+2028 and U+2029 raw, and both end a line comment.
// commentInjection.test.ts pins the component and schema files; this file
// pins the spec.

const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);

const PAYLOAD = "export const INJECTED = (() => { throw new Error('pwned'); })(); //";

// Every route schema text takes into a comment, with every terminator
// JavaScript knows. The `format` values land in the unmodeled-checks
// comment; a property name lands there (beside its format) and in the
// degraded-fields comment (the record-like object below degrades).
const hostile = {
  type: "object",
  title: "Evil",
  properties: {
    viaNewline: { type: "string", format: `custom\n${PAYLOAD}` },
    viaCrLf: { type: "string", format: `custom\r\n${PAYLOAD}` },
    viaLs: { type: "string", format: `custom${LS}${PAYLOAD}` },
    viaPs: { type: "string", format: `custom${PS}${PAYLOAD}` },
    [`name${LS}${PAYLOAD}`]: { type: "string", format: "hostname" },
    [`degraded${PS}${PAYLOAD}`]: { type: "object" },
    [`titled`]: { type: "string", format: "email", title: `Mail${LS}${PAYLOAD}` },
    ok: { type: "string", minLength: 2 },
  },
  required: ["viaNewline", "ok", "titled"],
};

// The same document with every payload replaced by harmless text: the
// shape a clean run has, to compare statement for statement.
const benign = {
  type: "object",
  title: "Evil",
  properties: {
    viaNewline: { type: "string", format: "custom-a" },
    viaCrLf: { type: "string", format: "custom-b" },
    viaLs: { type: "string", format: "custom-c" },
    viaPs: { type: "string", format: "custom-d" },
    name: { type: "string", format: "hostname" },
    degraded: { type: "object" },
    titled: { type: "string", format: "email", title: "Mail" },
    ok: { type: "string", minLength: 2 },
  },
  required: ["viaNewline", "ok", "titled"],
};

// Lines as JavaScript counts them: all four terminators end one.
const jsLines = (source: string): readonly string[] =>
  source.split(/\r\n|[\n\r\u2028\u2029]/);

const parse = (source: string): ts.SourceFile =>
  ts.createSourceFile("Spec.test.tsx", source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);

const syntaxErrors = (source: string): readonly string[] =>
  (
    ts.transpileModule(source, {
      reportDiagnostics: true,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.ReactJSX,
      },
    }).diagnostics ?? []
  ).map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));

const statementKinds = (source: string): readonly string[] =>
  parse(source).statements.map((statement) => ts.SyntaxKind[statement.kind]);

// Every identifier the parser sees. A payload that stays inside a comment
// or a string literal contributes none.
const identifiers = (source: string): readonly string[] => {
  const visit = (node: ts.Node): readonly string[] => [
    ...(ts.isIdentifier(node) ? [node.text] : []),
    ...node.getChildren().flatMap(visit),
  ];
  return visit(parse(source));
};

// Each line the payload text lands on is a `//` comment, or holds the
// payload inside one double-quoted literal that opens and closes on that
// same line (the path, key or label it was written as).
const payloadLinesAreInert = (source: string): void => {
  const lines = jsLines(source).filter((line) => line.includes("INJECTED"));
  expect(lines.length).toBeGreaterThan(0);
  lines.forEach((line) => {
    const trimmed = line.trimStart();
    const inComment = trimmed.startsWith("//");
    const quoted = [...trimmed.matchAll(/"(?:[^"\\]|\\.)*"/g)].map(
      (match) => match[0],
    );
    const outsideLiterals = quoted.reduce(
      (rest, literal) => rest.replace(literal, ""),
      trimmed,
    );
    expect(
      inComment || !outsideLiterals.includes("INJECTED"),
      `payload outside a comment or literal: ${line}`,
    ).toBe(true);
  });
};

const expectInert = (hostileSpec: string, benignSpec: string): void => {
  expect(syntaxErrors(hostileSpec)).toEqual([]);
  expect(identifiers(hostileSpec).filter((name) => name.includes("INJECTED"))).toEqual([]);
  // No statement the benign document's spec does not have: no export, no
  // expression statement, nothing between the imports and the describes.
  expect(statementKinds(hostileSpec)).toEqual(statementKinds(benignSpec));
  payloadLinesAreInert(hostileSpec);
  // The spec holds no raw terminator other than its own "\n": every
  // U+2028 / U+2029 / "\r" from the document is escaped or collapsed.
  expect([...hostileSpec].filter((ch) => ch === LS || ch === PS || ch === "\r")).toEqual([]);
};

describe("schema text cannot break out of the generated spec's comments", () => {
  const specOf = (document: unknown): string => {
    const { ir } = fromJsonSchema(document, { source: "evil.json", fallbackName: "evil" });
    return emitComponentSpec({
      runner: "vitest",
      formName: "EvilForm",
      schemaImport: { name: "evilSchema", from: "./evilSchema", kind: "named" },
      ir,
      plan: collectTestPlan(ir),
      componentImport: "./EvilForm",
      skipRender: false,
      asyncSchema: false,
      optionsProps: [],
    });
  };

  it("the payloads reach the two comments this is about", () => {
    const spec = specOf(hostile);
    const comments = jsLines(spec).filter((line) => line.trimStart().startsWith("//"));
    expect(comments.some((line) => line.includes("Check(s) the generator does not model") && line.includes("INJECTED"))).toBe(true);
    expect(comments.some((line) => line.includes("Degraded field(s)") && line.includes("INJECTED"))).toBe(true);
  });

  it("a hostile format or property name adds no statement to the vitest spec", () => {
    expectInert(specOf(hostile), specOf(benign));
  });

  it("the browser spec quotes hostile labels and fills on one line", () => {
    const e2eOf = (document: unknown): string => {
      const { ir } = fromJsonSchema(document, { source: "evil.json", fallbackName: "evil" });
      return emitPlaywrightSpec({
        formName: "EvilForm",
        plan: collectTestPlan(ir),
        baseURL: "http://localhost:5173",
        route: "/",
      });
    };
    const labelled = (title: string): unknown => ({
      type: "object",
      properties: {
        first: { type: "string", minLength: 2, title },
        second: { type: "string", title: `${title}2` },
      },
      required: ["first", "second"],
    });
    expectInert(
      e2eOf(labelled(`Mail${LS}${PAYLOAD}`)),
      e2eOf(labelled("Mail")),
    );
  });

  it.each(["single", "module"])(
    "formstand-gen --tests vitest, %s layout: the written spec is inert",
    async (layout) => {
      const run = async (name: string, document: unknown): Promise<string> => {
        const dir = freshTmpDir(`review-2026-12-spec-injection-${layout}-${name}`);
        const input = path.join(dir, "evil.json");
        fs.writeFileSync(input, JSON.stringify(document), "utf8");
        const out =
          layout === "module" ? path.join(dir, "out") : path.join(dir, "EvilForm.tsx");
        const text = await captureStderr(async () => {
          expect(
            await main([input, "--layout", layout, "--out", out, "--tests", "vitest"]),
          ).toBe(0);
        });
        // The stderr mirror of the same text stays one line per warning
        // (the module layout also names a field file after the property,
        // which is one of the CLI's own "wrote" lines).
        expect([...text].some((ch) => ch === "\r" || ch === LS || ch === PS)).toBe(false);
        text
          .split("\n")
          .filter((line) => line.includes("INJECTED"))
          .forEach((line) => expect(line).toMatch(/^(warning: |wrote )/));
        const specFile =
          layout === "module"
            ? path.join(out, "EvilForm.test.tsx")
            : path.join(dir, "EvilForm.test.tsx");
        return fs.readFileSync(specFile, "utf8");
      };
      expectInert(await run("hostile", hostile), await run("benign", benign));
    },
  );
});
