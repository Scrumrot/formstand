import fs from "node:fs";
import path from "node:path";
import { moduleSpecifier } from "../src/cli";
import {
  type EmitFormOptions,
  emitAntdForm,
  emitChakraForm,
  emitMantineForm,
  emitMuiForm,
  emitPlainForm,
  emitShadcnForm,
} from "../src/codegen";
import { fromZod } from "../src/fromZod";
import type { FieldSpec } from "../src/ir";
import { type ModuleFile, emitModuleForm } from "../src/moduleLayout";
import { applyFieldOverrides, parseFieldOverrides } from "../src/overrides";
import {
  antdStubPaths,
  chakraStubPaths,
  fixturesDir,
  mantineStubPaths,
  muiStubPaths,
  shadcnStubFile,
  typecheckDiagnostics,
} from "./helpers";

// Shared plumbing for the December 2026 review suites
// (review-2026-12.*.test.ts). Every case there is the same three steps:
// generate one or more forms for a named export of the review fixture
// module, write them, and typecheck the lot as ONE program per kit (a
// ts.createProgram re-parses the library source every call, so a program
// per form would multiply the suite's cost for no extra proof).

export type Kit = "plain" | "mui" | "shadcn" | "chakra" | "mantine" | "antd";

export const ALL_KITS: readonly Kit[] = [
  "plain",
  "mui",
  "shadcn",
  "chakra",
  "mantine",
  "antd",
];

export const KITS_ONLY: readonly Kit[] = [
  "mui",
  "shadcn",
  "chakra",
  "mantine",
  "antd",
];

type Emitter = (options: EmitFormOptions) => string;

const EMITTERS: Readonly<Record<Kit, Emitter>> = {
  plain: emitPlainForm,
  mui: emitMuiForm,
  shadcn: emitShadcnForm,
  chakra: emitChakraForm,
  mantine: emitMantineForm,
  antd: emitAntdForm,
};

const STUB_PATHS: Readonly<
  Record<Kit, Readonly<Record<string, readonly string[]>>>
> = {
  plain: {},
  mui: muiStubPaths,
  // shadcn's stub is ambient modules: it joins as a root file instead.
  shadcn: {},
  chakra: chakraStubPaths,
  mantine: mantineStubPaths,
  antd: antdStubPaths,
};

const STUB_FILES: Readonly<Record<Kit, readonly string[]>> = {
  plain: [],
  mui: [],
  shadcn: [shadcnStubFile],
  chakra: [],
  mantine: [],
  antd: [],
};

export const reviewFixtureFile = path.join(fixturesDir, "review202612Schemas.ts");

export type ReviewCase = Readonly<{
  // The fixture module's export the form binds.
  schemaName: string;
  // The runtime schema object behind that export.
  schema: unknown;
  // Config `fields` overrides, as formstand.config.ts would carry them.
  overrides?: Readonly<Record<string, unknown>>;
  extra?: Readonly<Pick<EmitFormOptions, "live" | "formProp" | "pathDepth">>;
  // Distinguishes two runs of one schema in the same directory.
  tag?: string;
}>;

const irOf = (testCase: ReviewCase, layout: "single" | "module"): FieldSpec =>
  testCase.overrides === undefined
    ? fromZod(testCase.schema)
    : applyFieldOverrides(
        fromZod(testCase.schema),
        parseFieldOverrides(testCase.overrides, "test"),
        layout,
        1,
      );

// "textareaOnlySchema" -> "TextareaOnlyForm" (+ the tag), the way the CLI
// derives a form name from an export.
export const formNameOf = (testCase: ReviewCase): string => {
  const stem = testCase.schemaName.replace(/Schema$/, "");
  return `${stem.charAt(0).toUpperCase()}${stem.slice(1)}${testCase.tag ?? ""}Form`;
};

export const schemaImportFor = (dir: string, schemaName: string) => ({
  name: schemaName,
  from: moduleSpecifier(dir, reviewFixtureFile),
  kind: "named" as const,
});

export type SingleOutput = Readonly<{ file: string; code: string }>;

export const emitSingle = (
  kit: Kit,
  testCase: ReviewCase,
  dir: string,
): SingleOutput => {
  const formName = formNameOf(testCase);
  const code = EMITTERS[kit]({
    ir: irOf(testCase, "single"),
    formName,
    schemaImport: schemaImportFor(dir, testCase.schemaName),
    ...(testCase.extra ?? {}),
  });
  const file = path.join(dir, `${formName}.tsx`);
  fs.writeFileSync(file, code, "utf8");
  return { file, code };
};

export type ModuleOutput = Readonly<{
  files: readonly ModuleFile[];
  written: readonly string[];
  // The emitted file at a module-relative path ("hooks.ts"), or "" when the
  // module did not write it.
  content: (relativePath: string) => string;
}>;

export const emitModule = (
  kit: Kit,
  testCase: ReviewCase,
  dir: string,
): ModuleOutput => {
  const formName = formNameOf(testCase);
  const moduleDir = path.join(dir, formName);
  const files = emitModuleForm({
    ir: irOf(testCase, "module"),
    formName,
    ui: kit,
    schemaImport: schemaImportFor(moduleDir, testCase.schemaName),
    ...(testCase.extra ?? {}),
  });
  const written = files.map((file) => {
    const dest = path.join(moduleDir, file.path);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, file.content, "utf8");
    return dest;
  });
  return {
    files,
    written,
    content: (relativePath) =>
      files.find((file) => file.path === relativePath)?.content ?? "",
  };
};

// Diagnostics with the scratch directory stripped, so a failure reads as
// "PayForm.tsx:12 Cannot find name ..." instead of an absolute path.
export const kitDiagnostics = (
  kit: Kit,
  files: readonly string[],
  dir: string,
): readonly string[] => {
  const prefix = `${dir.replace(/\\/g, "/")}/`;
  return typecheckDiagnostics(
    [...files, ...STUB_FILES[kit]],
    STUB_PATHS[kit],
  ).map((line) => line.replace(prefix, ""));
};
