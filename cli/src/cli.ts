#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
// Core module; importing it never touches stdin, the interface only opens
// inside the --wizard branch.
import { createRequire } from "node:module";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { createJiti } from "jiti";
import { camelCase, isReservedWord, pascalCase } from "./casing";
import { type ComponentNameCheck, checkComponentName } from "./componentName";
import { type FormstandConfig, type Layout, type TestsConfig } from "./config";
import {
  type UiTarget,
  DEFAULT_MUI_VERSION,
  MUI_VERSIONS,
  UI_CHOICES,
  UI_KITS,
  parseUiTarget,
} from "./uiTarget";
import { type Template, isTemplate } from "./template";
import {
  type FieldOverrides,
  applyFieldOverrides,
  parseFieldOverrides,
} from "./overrides";
import {
  type EmitFormOptions,
  type VisualOptions,
  type SchemaImport,
  FORMSTAND_PATH_DEPTH,
  FORMSTAND_PATH_DEPTH_MAX,
  depthWarningFrontier,
  droppedDefaultFieldPaths,
  emitChakraForm,
  emitAntdForm,
  emitMantineForm,
  emitMuiForm,
  emitPlainForm,
  emitShadcnForm,
  emitTemplateForm,
  emitZodSchema,
  collectOptionsProps,
  lineCommentText,
  overBudgetFieldPaths,
  todoFieldPaths,
  truncatedFieldPaths,
  unaddressableFieldPaths,
  unmodeledCheckPaths,
} from "./codegen";
import { NESTING_LIMIT_TODO } from "./depth";
import { collectTestPlan } from "./testCases";
import { emitComponentSpec, emitPlaywrightSpec } from "./testsEmit";
import { fromJsonSchema } from "./fromJsonSchema";
import { fromType } from "./fromType";
import { fromZod, isZodSchema } from "./fromZod";
import type { FieldSpec } from "./ir";
import {
  type EmitModuleOptions,
  type ModuleFile,
  MODULE_FILE_HEADER,
  emitModuleForm,
  joinModuleFiles,
} from "./moduleLayout";
import { type WizardIo, runWizard } from "./wizard";

// The --ui flag spelling and mui enumeration, built from UI_KITS /
// MUI_VERSIONS directly (uiTarget.ts is the single source of truth) so HELP
// can't drift from what the parser accepts, no regex surgery on the prose
// UI_CHOICES string: "plain|mui[@5|6|7|9]|shadcn|...".
const UI_FLAG_CHOICES = UI_KITS.map((kit) =>
  kit === "mui" ? `mui[@${MUI_VERSIONS.join("|")}]` : kit,
).join("|");
const MUI_CHOICE_LIST = MUI_VERSIONS.map((version) => `mui@${version}`).join(
  ", ",
);

const HELP = `formstand-gen: generate formstand form components

Usage:
  formstand-gen <input.ts> [options]

Input:
  A TypeScript module exporting a zod schema (default), any TypeScript file
  when --type names an exported type/interface, or a .json file holding a
  JSON Schema or OpenAPI 3.x document (--schema picks one schema out of an
  OpenAPI document). The type and .json modes generate a zod schema source
  file alongside the component.

Options:
  --export <name>     which export holds the zod schema (default: the default
                      export, or the sole zod-schema export)
  --type <TypeName>   generate from an exported TS type/interface instead
  --schema <name|#/pointer>
                      (.json input) which schema to generate from: a component
                      schema name, or a full "#/..." JSON pointer (which can
                      reach an operation's request body). Required when an
                      OpenAPI document declares several component schemas
  --ui <${UI_FLAG_CHOICES}>
                      component flavor (default: plain). mui may pin an
                      @mui/material major: ${MUI_CHOICE_LIST}; bare
                      mui means mui@${DEFAULT_MUI_VERSION}. Only React-19-capable majors are
                      supported (formstand peers react ^19, so MUI 4 and
                      older can't install alongside it; MUI skipped 8).
                      chakra targets @chakra-ui/react 3 (the only supported
                      major; "chakra@3" spells the same thing) and assumes
                      the host app mounts ChakraProvider. mantine targets
                      @mantine/core 9, the current major ("mantine@9" spells
                      the same thing) and assumes the host app mounts
                      MantineProvider. antd targets antd 6, the current
                      major ("antd@6" spells the same thing); no provider is
                      required, and antd's own Form/Form.Item is never
                      emitted, formstand owns the form state.
  --layout <single|module>
                      single: one component file (default). module: a
                      feature-module folder (schema.ts/types.ts/hooks.ts via
                      createFormHooks, a shared adapter for the kit uis, one
                      file per field, one per section); --out names the
                      folder. Requires formstand >= 0.7.
  --sections <flat|panel|collapsible>
                      section chrome: flat headings (default), bordered
                      panels, or expandable sections
  --columns <1|2|3>   evenly spaced field columns inside each section
                      (default: 1); multi-row content spans the full row
  --max-depth <n>     schema/type nesting budget before a level degrades to a
                      string + TODO (default: the path budget + 2, so 11 at
                      default flags; also bounds nested-array row extraction)
  --path-depth <n>    typed-path budget in segments (default 9, formstand's
                      own): bindings past it degrade to a TODO. Raising it
                      emits pathDepth: n into the form's options so the
                      library's FieldPath union widens to match (1-25)
  --name <MyForm>     component name (default: derived from the schema/type)
  --out <file>        write the component here instead of stdout
  --schema-out <file> (--type / .json input) where to write the generated zod
                      schema (default: <schemaName>.ts next to --out)
  --live              live/no-submit form (a map or preview consumes values
                      as they change): omits the submit scaffold entirely,
                      adds an optional onValuesChange prop wired through
                      form.watchValues, and defaults the emitted validation
                      mode to "onChange" instead of "onBlur"
  --form-prop         the page owns the form: the component takes a typed
                      "form" prop instead of creating one, and the useForm
                      scaffold is emitted as an exported use{Name}Form hook.
                      --layout single only: the module layout's form is a
                      singleton the page already owns by importing it
  --no-live, --no-form-prop
                      turn the mode off for this run when the config file
                      sets live: true / formProp: true (an explicit flag
                      always wins over the config)
  --tests <list>      emit generated specs beside the component: a comma
                      list of vitest, jest, playwright (vitest and jest are
                      the same component spec with different globals; pick
                      one). Store-level cases ride formstand/testing
                      (formstand >= 0.20); render cases use the config's
                      tests.renderWrapper; playwright needs
                      tests.playwright.baseURL in the config. Requires --out.
  --template <file>   custom template module (default-export defineTemplate)
                      for a UI kit formstand doesn't ship, overrides the
                      per-kind field rendering, inheriting the plain form
                      scaffold. --layout single only. Overrides --ui.
  --config <file>     config file (default: formstand.config.{ts,mts,js,mjs}
                      in the working directory). Holds project defaults for
                      ui/layout/sections/columns (explicit flags win) and
                      per-field component overrides: fields maps exact dot
                      paths ("*" = one array-index segment) to overrides,
                      e.g. { "icao": { component: "autocomplete",
                      optionsProp: true } }, see the README's config
                      section for the options rules per field kind.
  --watch             regenerate whenever the input file changes (requires
                      --out)
  --force             overwrite existing output files
  --json              machine-readable run: ONE JSON document on stdout
                      ({ ok, files: [{ path, content, written }], notes,
                      error? }) and nothing else; files are still written
                      when --out is given, and described either way. For
                      agents and scripts. Not with --watch.
  --manifest          print a JSON description of this generator (inputs,
                      flags, kits, layouts, output shape) and exit. Runs
                      alone.
  --wizard            ask the questions the flags answer, one at a time, and
                      end by printing the composed command so the run is
                      reproducible without the wizard. Runs ALONE (no other
                      flags) and only when asked, never from a TTY check.
                      Prompts write to stderr, so stdout output stays pipeable.
  -h, --help          show this help

Examples:
  formstand-gen src/profileSchema.ts --out src/ProfileForm.tsx
  formstand-gen src/types.ts --type Profile --ui mui --out src/ProfileForm.tsx
  formstand-gen api.json --schema Order --out src/OrderForm.tsx
  formstand-gen src/profileSchema.ts --ui shadcn --out src/ProfileForm.tsx
  formstand-gen src/profileSchema.ts --ui chakra --out src/ProfileForm.tsx
  formstand-gen src/profileSchema.ts --ui mantine --out src/ProfileForm.tsx
  formstand-gen src/profileSchema.ts --ui antd --out src/ProfileForm.tsx
  formstand-gen src/profileSchema.ts --layout module --out src/ProfileForm
  formstand-gen src/profileSchema.ts --ui mui --sections panel --columns 2
  formstand-gen src/profileSchema.ts --ui mui@5 --out src/ProfileForm.tsx
  formstand-gen src/profileSchema.ts --template ./mantine.template.ts --out src/ProfileForm.tsx
  formstand-gen src/profileSchema.ts --json
  formstand-gen --manifest
`;

const LAYOUT_VALUES: readonly Layout[] = ["single", "module"];

const isLayout = (value: string): value is Layout =>
  (LAYOUT_VALUES as readonly string[]).includes(value);

type Sections = VisualOptions["sections"];

const SECTIONS_VALUES: readonly Sections[] = ["flat", "panel", "collapsible"];

const isSections = (value: string): value is Sections =>
  (SECTIONS_VALUES as readonly string[]).includes(value);

type Columns = VisualOptions["columns"];

const COLUMNS_BY_TEXT: Readonly<Record<string, Columns>> = {
  "1": 1,
  "2": 2,
  "3": 3,
};

// The column count a flag or config value names, or undefined. Own keys
// only: the table is a plain object, and indexing it with the user's text
// found Object.prototype members, so `--columns toString` (or constructor,
// or __proto__) was not undefined, passed as the column count, and a config
// file saying the same exited 0. Same guard --schema's name lookup has.
const columnsFromText = (text: string): Columns | undefined =>
  Object.hasOwn(COLUMNS_BY_TEXT, text) ? COLUMNS_BY_TEXT[text] : undefined;

type CliOptions = Readonly<{
  input: string;
  exportName?: string;
  typeName?: string;
  // --schema: which schema inside a .json input (a component name or a
  // "#/..." pointer). Never applies to TS inputs.
  schema?: string;
  ui: UiTarget;
  layout: Layout;
  sections: Sections;
  columns: Columns;
  live: boolean;
  formProp: boolean;
  name?: string;
  out?: string;
  schemaOut?: string;
  config?: string;
  template?: string;
  // Per-field component overrides from the config file (no flag spelling,
  // structured per-path data belongs in formstand.config.ts).
  fields?: FieldOverrides;
  maxDepth?: number;
  // --path-depth: the typed-path budget in segments (default 9, the
  // library's). Emitted into the form's `pathDepth` option; also the base
  // the walker budget derives from when --max-depth is absent.
  pathDepth?: number;
  watch: boolean;
  force: boolean;
  // --json: one JSON document on stdout describing the run (see runJson).
  json: boolean;
  // --tests: which spec files to emit beside the component (vitest OR
  // jest for the component spec, plus playwright). Empty = none.
  tests: readonly ("vitest" | "jest" | "playwright")[];
  // The config's tests block (renderWrapper / playwright), config-only,
  // like `fields`: project facts, not per-invocation choices.
  testsConfig?: TestsConfig;
}>;

// What the flag parser produces: the config-mergeable axes stay undefined
// until resolveOptions applies config values and then the defaults, so
// "--ui plain" (explicit) and "no --ui" (config decides) are distinct.
export type ParsedCliOptions = Readonly<{
  input: string;
  exportName?: string;
  typeName?: string;
  schema?: string;
  ui?: UiTarget;
  layout?: Layout;
  sections?: Sections;
  columns?: Columns;
  // Boolean scaffold modes: undefined until the flag appears, so the config
  // file's live/formProp defaults still apply when the flag is absent.
  live?: boolean;
  formProp?: boolean;
  name?: string;
  out?: string;
  schemaOut?: string;
  config?: string;
  template?: string;
  maxDepth?: number;
  // --path-depth: the typed-path budget in segments (default 9, the
  // library's). Emitted into the form's `pathDepth` option; also the base
  // the walker budget derives from when --max-depth is absent.
  pathDepth?: number;
  watch: boolean;
  force: boolean;
  json: boolean;
  tests?: readonly ("vitest" | "jest" | "playwright")[];
}>;

type ParseResult =
  | Readonly<{ kind: "help" }>
  | Readonly<{ kind: "error"; message: string }>
  | Readonly<{ kind: "ok"; options: ParsedCliOptions }>;

type PartialOptions = Readonly<{
  input?: string;
  tests?: readonly ("vitest" | "jest" | "playwright")[];
  exportName?: string;
  typeName?: string;
  schema?: string;
  ui?: UiTarget;
  layout?: Layout;
  sections?: Sections;
  columns?: Columns;
  live?: boolean;
  formProp?: boolean;
  name?: string;
  out?: string;
  schemaOut?: string;
  config?: string;
  template?: string;
  maxDepth?: number;
  // --path-depth: the typed-path budget in segments (default 9, the
  // library's). Emitted into the form's `pathDepth` option; also the base
  // the walker budget derives from when --max-depth is absent.
  pathDepth?: number;
  watch: boolean;
  force: boolean;
  json: boolean;
}>;

const VALUE_FLAGS: Readonly<
  Record<
    string,
    | "exportName"
    | "typeName"
    | "schema"
    | "layout"
    | "name"
    | "out"
    | "schemaOut"
    | "config"
    | "template"
  >
> = {
  "--export": "exportName",
  "--type": "typeName",
  "--schema": "schema",
  "--layout": "layout",
  "--name": "name",
  "--out": "out",
  "--schema-out": "schemaOut",
  "--config": "config",
  "--template": "template",
};

const parseRest = (
  args: readonly string[],
  acc: PartialOptions,
): ParseResult => {
  const [head, ...rest] = args;
  if (head === undefined) {
    return acc.input === undefined
      ? { kind: "error", message: "missing input file" }
      : { kind: "ok", options: { ...acc, input: acc.input } };
  }
  if (head === "--help" || head === "-h") return { kind: "help" };
  if (head === "--force") return parseRest(rest, { ...acc, force: true });
  if (head === "--json") return parseRest(rest, { ...acc, json: true });
  if (head === "--watch") return parseRest(rest, { ...acc, watch: true });
  if (head === "--live") return parseRest(rest, { ...acc, live: true });
  // The negations exist for config files that set live/formProp to true:
  // resolveOptions reads `parsed.live ?? config.live`, so only an explicit
  // false can turn a configured mode off for one run.
  if (head === "--no-live") return parseRest(rest, { ...acc, live: false });
  if (head === "--no-form-prop") {
    return parseRest(rest, { ...acc, formProp: false });
  }
  if (head === "--tests") {
    const [value, ...after] = rest;
    if (value === undefined) {
      return { kind: "error", message: `missing value for ${head}` };
    }
    const names = value.split(",").map((entry) => entry.trim());
    const known = ["vitest", "jest", "playwright"] as const;
    const bad = names.find(
      (entry) => !(known as readonly string[]).includes(entry),
    );
    if (bad !== undefined) {
      return {
        kind: "error",
        message: `--tests: unknown runner "${bad}" (expected a comma list of vitest, jest, playwright)`,
      };
    }
    return parseRest(after, {
      ...acc,
      tests: [...new Set(names)] as readonly ("vitest" | "jest" | "playwright")[],
    });
  }
  if (head === "--form-prop") {
    return parseRest(rest, { ...acc, formProp: true });
  }
  if (head === "--ui") {
    const [value, ...after] = rest;
    if (value === undefined) {
      return { kind: "error", message: `missing value for ${head}` };
    }
    // "--ui mui@5" parses to a structured target here, so everything past
    // the flag layer works with { kit, version } instead of strings.
    const parsed = parseUiTarget(value);
    if (parsed.kind === "error") {
      return { kind: "error", message: `--ui ${parsed.message}` };
    }
    return parseRest(after, { ...acc, ui: parsed.target });
  }
  if (head === "--sections") {
    const [value, ...after] = rest;
    if (value === undefined) {
      return { kind: "error", message: `missing value for ${head}` };
    }
    if (!isSections(value)) {
      return {
        kind: "error",
        message: `--sections must be one of ${SECTIONS_VALUES.map((s) => `"${s}"`).join(", ")}, got "${value}"`,
      };
    }
    return parseRest(after, { ...acc, sections: value });
  }
  if (head === "--columns") {
    const [value, ...after] = rest;
    if (value === undefined) {
      return { kind: "error", message: `missing value for ${head}` };
    }
    const columns = columnsFromText(value);
    if (columns === undefined) {
      return {
        kind: "error",
        message: `--columns must be 1, 2, or 3, got "${value}"`,
      };
    }
    return parseRest(after, { ...acc, columns });
  }
  if (head === "--max-depth") {
    const [value, ...after] = rest;
    if (value === undefined) {
      return { kind: "error", message: `missing value for ${head}` };
    }
    // A positive integer: the schema/type nesting budget the walkers spend
    // before a level degrades to a string + TODO (the recursion backstop).
    const maxDepth = /^[1-9][0-9]*$/.test(value) ? Number(value) : undefined;
    if (maxDepth === undefined) {
      return {
        kind: "error",
        message: `--max-depth must be a positive integer, got "${value}"`,
      };
    }
    return parseRest(after, { ...acc, maxDepth });
  }
  if (head === "--path-depth") {
    const [value, ...after] = rest;
    if (value === undefined) {
      return { kind: "error", message: `missing value for ${head}` };
    }
    // 1..25: createForm's `pathDepth` option is constrained to the
    // library's PathDepth union (0-25); 0 would bind nothing, so it is
    // refused here rather than emitting a form with no addressable field.
    const pathDepth = /^[1-9][0-9]*$/.test(value) ? Number(value) : undefined;
    if (pathDepth === undefined || pathDepth > FORMSTAND_PATH_DEPTH_MAX) {
      return {
        kind: "error",
        message: `--path-depth must be an integer from 1 to ${FORMSTAND_PATH_DEPTH_MAX}, got "${value}"`,
      };
    }
    return parseRest(after, { ...acc, pathDepth });
  }
  // Own keys only, like every lookup of user text in a plain-object table
  // (see --columns above): a positional input named `toString`,
  // `constructor` or `__proto__` used to find the inherited member here and
  // was read as a value flag ("missing value for toString").
  const key = Object.hasOwn(VALUE_FLAGS, head) ? VALUE_FLAGS[head] : undefined;
  if (key !== undefined) {
    const [value, ...after] = rest;
    if (value === undefined) {
      return { kind: "error", message: `missing value for ${head}` };
    }
    if (head === "--layout" && !isLayout(value)) {
      return {
        kind: "error",
        message: `--layout must be one of ${LAYOUT_VALUES.map((layout) => `"${layout}"`).join(", ")}, got "${value}"`,
      };
    }
    // The name is interpolated verbatim as a declared identifier (and, for
    // --layout module, as file names and the index.ts export) and is a JSX
    // tag in the generated spec, so it must be an identifier that starts
    // uppercase. The rule lives in checkComponentName, shared with the
    // wizard's name question so the two cannot drift again; only the
    // wording is this flag's own.
    const nameCheck: ComponentNameCheck =
      head === "--name" ? checkComponentName(value) : { kind: "ok" };
    switch (nameCheck.kind) {
      case "not-identifier":
        return {
          kind: "error",
          message: `--name must be a valid identifier (PascalCase recommended, e.g. ProfileForm), got "${value}"`,
        };
      case "lowercase-first":
        return {
          kind: "error",
          message: `--name must start with an uppercase letter (React treats a lowercase <${value} /> as a DOM tag), e.g. ${nameCheck.suggestion}, got "${value}"`,
        };
      case "ok":
        return parseRest(after, { ...acc, [key]: value });
    }
  }
  if (head.startsWith("-")) {
    return { kind: "error", message: `unknown flag ${head}` };
  }
  if (acc.input !== undefined) {
    return {
      kind: "error",
      message: `unexpected extra argument "${head}" (input already set to "${acc.input}")`,
    };
  }
  return parseRest(rest, { ...acc, input: head });
};

export const parseArgs = (argv: readonly string[]): ParseResult =>
  parseRest(argv, { watch: false, force: false, json: false });

const CONFIG_BASENAMES = [
  "formstand.config.ts",
  "formstand.config.mts",
  "formstand.config.js",
  "formstand.config.mjs",
];

// The config after validation: same shape as FormstandConfig, but with the
// ui spelling already parsed to a structured target (the same parser the
// --ui flag uses).
type LoadedConfig = Readonly<
  Omit<FormstandConfig, "ui"> & { ui?: UiTarget }
>;

// Validate an unknown config value against the same guards the flags use,
// so a typo'd config fails as loudly as a typo'd flag.
const parseConfig = (raw: unknown, from: string): LoadedConfig => {
  if (typeof raw !== "object" || raw === null) {
    throw new Error(`${from}: expected a default-exported config object`);
  }
  const record = raw as Readonly<Record<string, unknown>>;
  const known = new Set([
    "ui",
    "layout",
    "sections",
    "columns",
    "live",
    "formProp",
    "template",
    "fields",
    "tests",
  ]);
  Object.keys(record)
    .filter((key) => !known.has(key))
    .forEach((key) => {
      stderr(`note: ${from}: ignoring unknown config key "${key}"`);
    });
  const {
    ui,
    layout,
    sections,
    columns,
    live,
    formProp,
    template,
    fields,
    tests,
  } = record;
  const uiTarget =
    ui === undefined
      ? undefined
      : typeof ui === "string"
        ? parseUiTarget(ui)
        : ({ kind: "error", message: `must be one of ${UI_CHOICES}` } as const);
  if (uiTarget !== undefined && uiTarget.kind === "error") {
    throw new Error(`${from}: ui ${uiTarget.message}`);
  }
  if (
    layout !== undefined &&
    (typeof layout !== "string" || !isLayout(layout))
  ) {
    throw new Error(
      `${from}: layout must be one of ${LAYOUT_VALUES.join(", ")}`,
    );
  }
  if (
    sections !== undefined &&
    (typeof sections !== "string" || !isSections(sections))
  ) {
    throw new Error(
      `${from}: sections must be one of ${SECTIONS_VALUES.join(", ")}`,
    );
  }
  const columnsValue =
    columns === undefined ? undefined : columnsFromText(String(columns));
  if (columns !== undefined && columnsValue === undefined) {
    throw new Error(`${from}: columns must be 1, 2, or 3`);
  }
  if (live !== undefined && typeof live !== "boolean") {
    throw new Error(`${from}: live must be a boolean`);
  }
  if (formProp !== undefined && typeof formProp !== "boolean") {
    throw new Error(`${from}: formProp must be a boolean`);
  }
  if (template !== undefined && typeof template !== "string") {
    throw new Error(`${from}: template must be a path string`);
  }
  // Shape-checked here (component/optionsProp spellings); the paths are
  // validated against the walked schema later, in applyFieldOverrides.
  const fieldOverrides =
    fields === undefined ? undefined : parseFieldOverrides(fields, from);
  // The tests block used to be dropped here (not in the known set, not
  // destructured), so a configured renderWrapper or baseURL never reached
  // buildTests and --tests had no config default. Same loud shape checks as
  // the other keys: a typo'd runner fails like a typo'd --tests value.
  const testsConfig =
    tests === undefined ? undefined : parseTestsConfig(tests, from);
  return {
    ...(uiTarget !== undefined ? { ui: uiTarget.target } : {}),
    ...(layout !== undefined ? { layout: layout as Layout } : {}),
    ...(sections !== undefined ? { sections: sections as Sections } : {}),
    ...(columnsValue !== undefined ? { columns: columnsValue } : {}),
    ...(live !== undefined ? { live } : {}),
    ...(formProp !== undefined ? { formProp } : {}),
    // Config-relative so `template: "./x.ts"` resolves next to the config,
    // not the cwd. An explicit --template (already cwd-absolute) wins in
    // resolveOptions.
    ...(typeof template === "string"
      ? { template: path.resolve(path.dirname(from), template) }
      : {}),
    ...(fieldOverrides !== undefined ? { fields: fieldOverrides } : {}),
    ...(testsConfig !== undefined ? { tests: testsConfig } : {}),
  };
};

const TEST_RUNNERS = ["vitest", "jest", "playwright"] as const;

type TestRunnerName = (typeof TEST_RUNNERS)[number];

const isTestRunner = (value: unknown): value is TestRunnerName =>
  typeof value === "string" &&
  (TEST_RUNNERS as readonly string[]).includes(value);

// The config's tests block, shape-checked against TestsConfig (config.ts):
// runners is a subset of the --tests spellings, renderWrapper an import
// specifier, playwright a { baseURL, route? } record. Loud on every miss,
// because a silently ignored baseURL is exactly the bug this replaces.
const parseTestsConfig = (raw: unknown, from: string): TestsConfig => {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error(`${from}: tests must be an object`);
  }
  const record = raw as Readonly<Record<string, unknown>>;
  const { runners, renderWrapper, playwright } = record;
  if (
    runners !== undefined &&
    (!Array.isArray(runners) || !runners.every(isTestRunner))
  ) {
    throw new Error(
      `${from}: tests.runners must be an array of ${TEST_RUNNERS.join(", ")}`,
    );
  }
  if (renderWrapper !== undefined && typeof renderWrapper !== "string") {
    throw new Error(
      `${from}: tests.renderWrapper must be an import specifier string`,
    );
  }
  if (
    playwright !== undefined &&
    (typeof playwright !== "object" ||
      playwright === null ||
      Array.isArray(playwright))
  ) {
    throw new Error(`${from}: tests.playwright must be an object`);
  }
  const pw =
    playwright === undefined
      ? undefined
      : (playwright as Readonly<Record<string, unknown>>);
  if (pw !== undefined && pw["baseURL"] !== undefined && typeof pw["baseURL"] !== "string") {
    throw new Error(`${from}: tests.playwright.baseURL must be a string`);
  }
  if (pw !== undefined && pw["route"] !== undefined && typeof pw["route"] !== "string") {
    throw new Error(`${from}: tests.playwright.route must be a string`);
  }
  const baseURL = pw?.["baseURL"];
  const route = pw?.["route"];
  return {
    ...(Array.isArray(runners)
      ? { runners: [...new Set(runners.filter(isTestRunner))] }
      : {}),
    ...(typeof renderWrapper === "string" ? { renderWrapper } : {}),
    ...(pw !== undefined
      ? {
          playwright: {
            ...(typeof baseURL === "string" ? { baseURL } : {}),
            ...(typeof route === "string" ? { route } : {}),
          },
        }
      : {}),
  };
};

const loadConfig = async (explicit?: string): Promise<LoadedConfig> => {
  const file =
    explicit !== undefined
      ? path.resolve(explicit)
      : CONFIG_BASENAMES.map((name) => path.resolve(name)).find((candidate) =>
          fs.existsSync(candidate),
        );
  if (file === undefined) return {};
  if (explicit !== undefined && !fs.existsSync(file)) {
    throw new Error(`config file not found: ${explicit}`);
  }
  const mod = await loadModule(file, relToCwd(file));
  // jiti's ESM interop may flatten the default export; accept either shape.
  const candidate = mod["default"] ?? mod;
  return parseConfig(candidate, relToCwd(file));
};

// Flags win over config; config wins over built-in defaults.
// Load and validate a custom template module (same jiti path as schemas).
const loadTemplate = async (file: string): Promise<Template> => {
  const abs = path.resolve(file);
  if (!fs.existsSync(abs)) {
    throw new Error(`template file not found: ${file}`);
  }
  const mod = await loadModule(abs, relToCwd(abs));
  const candidate = mod["default"] ?? mod;
  if (!isTemplate(candidate)) {
    throw new Error(
      `${relToCwd(abs)}: not a valid template, default-export defineTemplate({ name, leaf })`,
    );
  }
  return candidate;
};

export const resolveOptions = (
  parsed: ParsedCliOptions,
  config: LoadedConfig,
): CliOptions => ({
  ...parsed,
  ui: parsed.ui ?? config.ui ?? { kit: "plain" },
  layout: parsed.layout ?? config.layout ?? "single",
  sections: parsed.sections ?? config.sections ?? "flat",
  columns: parsed.columns ?? config.columns ?? 1,
  live: parsed.live ?? config.live ?? false,
  formProp: parsed.formProp ?? config.formProp ?? false,
  ...(parsed.template ?? config.template
    ? { template: parsed.template ?? config.template }
    : {}),
  // Config-only (no flag): per-field component overrides.
  ...(config.fields !== undefined ? { fields: config.fields } : {}),
  tests: parsed.tests ?? config.tests?.runners ?? [],
  ...(config.tests !== undefined ? { testsConfig: config.tests } : {}),
});

const visualOf = (options: CliOptions): VisualOptions => ({
  sections: options.sections,
  columns: options.columns,
});

// The scaffold-mode axes (--live / --form-prop), in EmitFormOptions shape,
// spread into every emit call of both layouts.
const scaffoldFlagsOf = (
  options: CliOptions,
): Readonly<Pick<EmitFormOptions, "live" | "formProp">> => ({
  live: options.live,
  formProp: options.formProp,
});

// The run's typed-path budget: --path-depth, else the library default.
const pathDepthOf = (options: CliOptions): number =>
  options.pathDepth ?? FORMSTAND_PATH_DEPTH;

// The same axis in EmitFormOptions shape, spread into every emit call so
// a run without the flag leaves the option absent (exactOptionalPropertyTypes
// forbids an explicit undefined) and default-flag output stays identical.
const pathDepthFlagOf = (
  options: CliOptions,
): Readonly<Pick<EmitFormOptions, "pathDepth">> =>
  options.pathDepth === undefined ? {} : { pathDepth: options.pathDepth };

// The walker's nesting budget: --max-depth, else derived from the PATH
// budget (+2, so a leaf one past the path budget is still walked
// truthfully and degrades through the path budget, not by truncation).
// Derived from the run's path budget, not the library constant, so
// --path-depth 12 alone walks deep enough to bind 12-segment paths.
const walkerBudgetOf = (options: CliOptions): number =>
  options.maxDepth ?? pathDepthOf(options) + 2;

// The generated-tests emission for one run (design:
// cli/design/generated-tests.md): the component spec (vitest or jest),
// the browser spec when the config carries a baseURL, and the honest
// degradations, render cases it.skip with the reason when the spec
// cannot construct the render itself (kit output without a wrapper,
// --live's missing submit button, --form-prop's page-owned form).
type TestsEmission = Readonly<{
  files: readonly Readonly<{ name: string; content: string }>[];
}>;

// The zod-mode async probe: safeParse THROWS on a schema that needs
// parseAsync, with the message the library's own detection keys on.
const probeAsyncSchema = (schema: unknown): boolean => {
  try {
    (schema as Readonly<{ safeParse: (v: unknown) => unknown }>).safeParse(
      {},
    );
    return false;
  } catch (e) {
    return (
      e instanceof Error &&
      /Encountered Promise during synchronous parse/i.test(e.message)
    );
  }
};

const buildTests = (
  options: CliOptions,
  args: Readonly<{
    ir: FieldSpec;
    formName: string;
    schemaImport: SchemaImport;
    componentImport: string;
    asyncSchema: boolean;
  }>,
): TestsEmission => {
  const componentRunner = options.tests.find(
    (runner): runner is "vitest" | "jest" =>
      runner === "vitest" || runner === "jest",
  );
  const wantsPlaywright = options.tests.includes("playwright");
  if (componentRunner === undefined && !wantsPlaywright) {
    return { files: [] };
  }
  // The plan draws the same path-depth boundary as the emitters: a field
  // the component degrades to a depth TODO gets no case in either spec.
  const plan = collectTestPlan(args.ir, pathDepthOf(options));
  const kitLike = options.ui.kit !== "plain";
  const renderWrapper = options.testsConfig?.renderWrapper;
  const skipRenderReason = options.live
    ? "--live forms have no submit scaffold; drive the render from your page's own tests, then delete these .skip markers"
    : options.formProp
      ? "--form-prop components need the page's form instance; render from your own test via the exported hook, then delete these .skip markers"
      : kitLike && renderWrapper === undefined
        ? "kit output renders inside its provider: set tests.renderWrapper in formstand.config.ts, regenerate, and these cases run"
        : undefined;
  if (
    componentRunner !== undefined &&
    kitLike &&
    renderWrapper === undefined &&
    !options.live &&
    !options.formProp
  ) {
    stderr(
      "warning: --tests on kit output with no tests.renderWrapper configured, render-layer cases emitted as it.skip",
    );
  }
  const spec =
    componentRunner === undefined
      ? undefined
      : emitComponentSpec({
          runner: componentRunner,
          formName: args.formName,
          schemaImport: args.schemaImport,
          ir: args.ir,
          plan,
          componentImport: args.componentImport,
          ...(renderWrapper !== undefined ? { renderWrapper } : {}),
          skipRender: skipRenderReason !== undefined,
          ...(skipRenderReason !== undefined ? { skipRenderReason } : {}),
          asyncSchema: args.asyncSchema,
          optionsProps: collectOptionsProps(args.ir, pathDepthOf(options)).map(
            (entry) => entry.name,
          ),
          ...pathDepthFlagOf(options),
        });
  const baseURL = options.testsConfig?.playwright?.baseURL;
  const e2e = ((): string | undefined => {
    if (!wantsPlaywright) return undefined;
    if (options.live) {
      stderr(
        "note: --tests playwright skipped for a --live form (no submit button to drive)",
      );
      return undefined;
    }
    if (baseURL === undefined) {
      stderr(
        "note: --tests playwright skipped, set tests.playwright.baseURL in formstand.config.ts (a browser spec that guesses its URL is a broken spec with extra steps)",
      );
      return undefined;
    }
    return emitPlaywrightSpec({
      formName: args.formName,
      plan,
      baseURL,
      route: options.testsConfig?.playwright?.route ?? "/",
    });
  })();
  return {
    files: [
      ...(spec === undefined
        ? []
        : [{ name: `${args.formName}.test.tsx`, content: spec }]),
      ...(e2e === undefined
        ? []
        : [{ name: `${args.formName}.e2e.ts`, content: e2e }]),
    ],
  };
};

// "profileSchema" → "ProfileForm"; "Profile" → "ProfileForm".
const deriveFormName = (base: string): string => {
  const pascal = pascalCase(base.replace(/schema$/i, ""));
  return `${pascal.length === 0 ? "Generated" : pascal}Form`;
};

// Relative import specifier from one directory to a target module file.
export const moduleSpecifier = (fromDir: string, targetAbs: string): string => {
  const relative = path.relative(fromDir, targetAbs);
  // On Windows, path.relative across drives returns the target ABSOLUTE,
  // "./D:/schemas/x" would be an unresolvable specifier, so fail loudly at
  // generation time instead (main() reports thrown errors and exits 1).
  if (path.isAbsolute(relative)) {
    throw new Error(
      `cannot build a relative import from ${fromDir} to ${targetAbs} (different drives?); keep the input and --out on the same drive`,
    );
  }
  const specifier = relative
    .replace(/\\/g, "/")
    .replace(/\.(tsx|ts|mts|cts|jsx|js)$/, "");
  return specifier.startsWith(".") ? specifier : `./${specifier}`;
};

const relToCwd = (fileAbs: string): string => {
  const relative = path.relative(process.cwd(), fileAbs);
  return relative.length === 0 ? fileAbs : relative;
};

// Pre-flight overwrite check for every destination of a command, run before
// the first write so a refusal can never leave a half-written pair behind.
const assertWritable = (paths: readonly string[], force: boolean): void => {
  const existing = force ? [] : paths.filter((p) => fs.existsSync(p));
  const first = existing[0];
  if (first !== undefined) {
    throw new Error(`refusing to overwrite ${relToCwd(first)} (pass --force)`);
  }
};

const writeFile = (filePath: string, content: string): void => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
  output.sink?.file(relToCwd(filePath), content, true);
};

// A file the run produced but did not write (no --out): the terminal gets
// the text as before; a --json run records it under the name --out would
// have used, so an agent reading the document knows where it belongs.
const emitUnwritten = (suggestedPath: string, content: string): void => {
  if (output.sink === null) {
    stdout(content);
    return;
  }
  output.sink.file(suggestedPath, content, false);
};

const filesUnder = (dir: string): readonly string[] =>
  fs.existsSync(dir)
    ? fs
        .readdirSync(dir, { withFileTypes: true })
        .flatMap((entry) =>
          entry.isDirectory()
            ? filesUnder(path.join(dir, entry.name))
            : [path.join(dir, entry.name)],
        )
    : [];

// A file this generator wrote earlier: its first line is the header every
// emitted file starts with. That line is the ONLY evidence consulted, a
// file without it is the user's whatever its name, and is never touched.
const isGeneratedFile = (file: string): boolean =>
  fs.readFileSync(file, "utf8").split(/\r?\n/)[0] === MODULE_FILE_HEADER;

// The generated files from a previous run that the new run does not write
// (a removed section's sections/GoneSection.tsx). Left in place they still
// compile and still import the module's hooks, so the stale section looked
// like part of the regenerated module. They are NAMED, never deleted: the
// header says the file is the user's to edit, so a stale section may carry
// hand work, and a folder can hold a single-file component from another
// run under the same header. Deleting either would be silent loss; a line
// per file on stderr tells the user exactly what to remove.
const staleGeneratedFiles = (
  outDir: string,
  destinations: readonly string[],
): readonly string[] => {
  const keep = new Set(destinations.map((dest) => path.resolve(dest)));
  return filesUnder(outDir).filter(
    (file) => !keep.has(path.resolve(file)) && isGeneratedFile(file),
  );
};

// Module layout: write the whole folder (all destinations pre-checked so a
// refusal can never leave a half-written module), or stream it to stdout
// with the multi-file headers when no --out is given. Under --force (and
// the --watch reruns, which force) the previous run's generated files the
// new run no longer writes are listed on stderr as stale.
const emitModuleOutput = (
  files: readonly ModuleFile[],
  out: string | undefined,
  force: boolean,
): void => {
  if (out === undefined) {
    if (output.sink === null) {
      stdout(joinModuleFiles(files));
    } else {
      files.forEach((file) => emitUnwritten(file.path, file.content));
    }
    return;
  }
  const outDir = path.resolve(out);
  const destinations = files.map((file) => path.join(outDir, file.path));
  assertWritable(destinations, force);
  const stale = force ? staleGeneratedFiles(outDir, destinations) : [];
  files.forEach((file, i) => {
    const dest = destinations[i];
    if (dest !== undefined) {
      writeFile(dest, file.content);
      stderr(`wrote ${relToCwd(dest)}`);
    }
  });
  stale.forEach((file) => {
    warn(
      `warning: stale: ${relToCwd(file)} was generated by an earlier run and is not part of this one; delete it if its schema section is gone`,
    );
  });
};

type SchemaPick =
  | Readonly<{
      kind: "found";
      exportName: string;
      importKind: "named" | "default";
      schema: unknown;
    }>
  | Readonly<{ kind: "not-found"; message: string }>;

const availableExports = (mod: Readonly<Record<string, unknown>>): string => {
  const names = Object.keys(mod).join(", ");
  return names.length === 0 ? "none" : names;
};

// jiti's ESM interop can flatten a default export onto the namespace object
// itself (mod.safeParse works, while mod["default"] is an exotic binding),
// accept either shape.
const defaultExport = (
  mod: Readonly<Record<string, unknown>>,
): unknown =>
  isZodSchema(mod["default"])
    ? mod["default"]
    : isZodSchema(mod)
      ? mod
      : undefined;

// A named export reaches the generated file as `import { <name> }`, so it
// must be an identifier. ES2022 allows string-literal export names
// (`export { inner as "my schema" }`), which emitted `import { my schema }`
// and a file that did not parse. Aliasing (`import { "my schema" as x }`)
// needs TS 5.6, newer than the floor the generated code promises, so the
// rule is stated instead.
const isIdentifierName = (name: string): boolean =>
  /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) && !isReservedWord(name);

const unimportableName = (exportName: string, input: string): SchemaPick => ({
  kind: "not-found",
  message: `export "${exportName}" in ${input} is not a valid identifier, so it cannot be imported by name; re-export the schema under an identifier (export const mySchema = ...) and pass --export mySchema`,
});

const pickSchemaExport = (
  mod: Readonly<Record<string, unknown>>,
  exportName: string | undefined,
  input: string,
  fallbackName: string,
): SchemaPick => {
  if (exportName !== undefined) {
    const value =
      exportName === "default" ? defaultExport(mod) : mod[exportName];
    if (value === undefined) {
      return {
        kind: "not-found",
        message: `no export named "${exportName}" in ${input} (available: ${availableExports(mod)})`,
      };
    }
    if (!isZodSchema(value)) {
      return {
        kind: "not-found",
        message: `export "${exportName}" in ${input} is not a zod schema (for a TS type, use --type ${exportName})`,
      };
    }
    // "default" is not a legal local identifier: import it as a default
    // import under the module-derived fallback name.
    if (exportName === "default") {
      return {
        kind: "found",
        exportName: fallbackName,
        importKind: "default",
        schema: value,
      };
    }
    return isIdentifierName(exportName)
      ? { kind: "found", exportName, importKind: "named", schema: value }
      : unimportableName(exportName, input);
  }
  const dflt = defaultExport(mod);
  if (dflt !== undefined) {
    return {
      kind: "found",
      exportName: fallbackName,
      importKind: "default",
      schema: dflt,
    };
  }
  const zodExports = Object.entries(mod).filter(
    ([name, value]) => name !== "default" && isZodSchema(value),
  );
  const sole = zodExports[0];
  if (zodExports.length === 1 && sole !== undefined) {
    return isIdentifierName(sole[0])
      ? {
          kind: "found",
          exportName: sole[0],
          importKind: "named",
          schema: sole[1],
        }
      : unimportableName(sole[0], input);
  }
  if (zodExports.length === 0) {
    return {
      kind: "not-found",
      message: `no zod schema exports found in ${input} (available exports: ${availableExports(mod)}; for a TS type/interface, pass --type TypeName)`,
    };
  }
  return {
    kind: "not-found",
    message: `multiple zod schema exports in ${input} (${zodExports
      .map(([name]) => name)
      .join(", ")}); pick one with --export`,
  };
};

const emitComponent = (
  ui: UiTarget,
  options: EmitFormOptions,
  template?: Template,
): string => {
  if (template !== undefined) return emitTemplateForm(template, options);
  switch (ui.kit) {
    case "mui":
      return emitMuiForm({ ...options, muiVersion: ui.version });
    case "shadcn":
      return emitShadcnForm(options);
    case "chakra":
      return emitChakraForm(options);
    case "mantine":
      return emitMantineForm(options);
    case "antd":
      return emitAntdForm(options);
    case "plain":
      return emitPlainForm(options);
  }
};

// EmitModuleOptions speaks kit + optional muiVersion; flatten the parsed
// target into that shape for the module-layout call sites.
const moduleUiOf = (
  ui: UiTarget,
): Readonly<Pick<EmitModuleOptions, "ui" | "muiVersion">> =>
  ui.kit === "mui" ? { ui: "mui", muiVersion: ui.version } : { ui: ui.kit };

const stdout = (text: string): void => {
  process.stdout.write(text);
};

// Every stderr line of a run goes through here, so a --json run can fold
// them into its document instead of the terminal.
const stderr = (text: string): void => {
  if (output.sink !== null) {
    output.sink.line(text);
    return;
  }
  process.stderr.write(`${text}\n`);
};

// What a --json run records: the files it produced (written to disk under
// --out, or only described without it) and every line that would have gone
// to stderr. One sanctioned mutable ref at the process edge (like the
// watch debouncer and the wizard's readline): a run is one process, and
// threading a sink through three mode runners and both layouts would touch
// every emit site for a flag most runs never pass. Null means a normal run.
type JsonFile = Readonly<{ path: string; content: string; written: boolean }>;
type OutputSink = Readonly<{
  file: (relPath: string, content: string, written: boolean) => void;
  line: (text: string) => void;
}>;
const output: { sink: OutputSink | null } = { sink: null };

type JsonRun = Readonly<{
  ok: boolean;
  files: readonly JsonFile[];
  notes: readonly string[];
  error?: string;
}>;

// The --json run: the same main() with a collecting sink installed, then
// ONE document on stdout. Errors keep their exit code and land in `error`
// (the "error: ..." lines); "wrote <path>" lines are implied by
// written: true and dropped; everything else (warnings, notes) is `notes`.
// --watch never returns, so it is refused up front; --help keeps printing
// text, a document describing the help would help nobody.
const runJson = async (
  argv: readonly string[],
  wizardIo?: WizardIo,
): Promise<number> => {
  const rest = argv.filter((arg) => arg !== "--json");
  if (rest.includes("--watch")) {
    stdout(
      `${JSON.stringify({ ok: false, files: [], notes: [], error: "--json runs once and describes the run; drop --watch" } satisfies JsonRun)}\n`,
    );
    return 1;
  }
  const files: JsonFile[] = [];
  const lines: string[] = [];
  output.sink = {
    file: (relPath, content, written) => {
      files.push({ path: relPath.replace(/\\/g, "/"), content, written });
    },
    line: (text) => {
      lines.push(text);
    },
  };
  const code = await (async (): Promise<number> => {
    try {
      return await main(rest, wizardIo);
    } finally {
      output.sink = null;
    }
  })();
  const errors = lines
    .filter((line) => line.startsWith("error: "))
    .map((line) => line.slice("error: ".length));
  const notes = lines.filter(
    (line) => !line.startsWith("error: ") && !line.startsWith("wrote "),
  );
  const run: JsonRun = {
    ok: code === 0,
    files,
    notes,
    ...(code === 0 ? {} : { error: errors.join("; ") || `exit code ${String(code)}` }),
  };
  stdout(`${JSON.stringify(run)}\n`);
  return code;
};

// The generator described as data, for an agent or a tool that drives it
// without reading HELP: what it reads, which flags exist and which take a
// value, the kits/layouts/section styles it emits, and the shape a --json
// run prints. The choice lists derive from the same constants the parser
// uses, so a new kit or layout shows up here without a second listing.
const cliVersion = (): string => {
  const requireHere = createRequire(import.meta.url);
  const pkg = requireHere("../package.json") as Readonly<{ version?: unknown }>;
  return typeof pkg.version === "string" ? pkg.version : "unknown";
};

type ManifestFlag = Readonly<{ flag: string; value?: string; description: string }>;

const MANIFEST_FLAGS: readonly ManifestFlag[] = [
  { flag: "--export", value: "name", description: "which export of a zod module holds the schema" },
  { flag: "--type", value: "TypeName", description: "generate from a TypeScript type or interface in the input module" },
  { flag: "--schema", value: "name or #/pointer", description: ".json input: which schema in the document to generate from" },
  { flag: "--ui", value: "kit", description: "which UI kit the output binds to (see ui)" },
  { flag: "--layout", value: "single | module", description: "one component file, or a feature-module folder" },
  { flag: "--sections", value: "flat | panel | collapsible", description: "chrome around nested object sections" },
  { flag: "--columns", value: "1 | 2 | 3", description: "field columns inside each section" },
  { flag: "--live", description: "no submit scaffold; an onValuesChange prop and onChange mode" },
  { flag: "--form-prop", description: "the page owns the form: a form prop and a use{Name}Form hook" },
  { flag: "--no-live", description: "turn a configured live mode off for this run" },
  { flag: "--no-form-prop", description: "turn a configured form-prop mode off for this run" },
  { flag: "--name", value: "ComponentName", description: "component name; default derived from the schema or type" },
  { flag: "--out", value: "file or folder", description: "write here instead of stdout; a folder under --layout module" },
  { flag: "--schema-out", value: "file", description: "type and .json modes: where the generated zod schema goes" },
  { flag: "--max-depth", value: "n", description: "nesting budget before a level degrades to a string plus a TODO" },
  { flag: "--path-depth", value: "n", description: "typed-path budget in segments; emitted as the form's pathDepth" },
  { flag: "--config", value: "file", description: "config file; default formstand.config.{ts,mts,js,mjs}" },
  { flag: "--template", value: "file", description: "custom template module for a kit formstand does not ship; single layout only" },
  { flag: "--tests", value: "vitest | jest | playwright, comma list", description: "emit generated specs beside the component; requires --out" },
  { flag: "--watch", description: "regenerate on input changes; requires --out; not with --json" },
  { flag: "--force", description: "overwrite existing output files" },
  { flag: "--json", description: "one JSON document on stdout describing the run" },
  { flag: "--manifest", description: "print this document and exit; runs alone" },
  { flag: "--wizard", description: "interactive questions; runs alone" },
  { flag: "--help", description: "usage text" },
];

const manifest = (): string =>
  `${JSON.stringify(
    {
      name: "formstand-gen",
      package: "formstand-cli",
      version: cliVersion(),
      inputs: [
        { kind: "zod", description: "a TypeScript module exporting a zod schema (picked with --export, or the default/sole export)" },
        { kind: "type", description: "a TypeScript module with a type or interface, picked with --type; the zod schema is generated beside the component" },
        { kind: "json-schema", description: "a .json file holding a JSON Schema (2020-12) or an OpenAPI 3.x document, picked with --schema" },
      ],
      flags: MANIFEST_FLAGS,
      ui: UI_KITS.map((kit) =>
        kit === "mui" ? { kit, versions: MUI_VERSIONS, default: DEFAULT_MUI_VERSION } : { kit },
      ),
      layouts: LAYOUT_VALUES,
      sections: SECTIONS_VALUES,
      columns: Object.values(COLUMNS_BY_TEXT),
      tests: ["vitest", "jest", "playwright"],
      output: {
        json: "with --json, stdout holds exactly one document: { ok: boolean, files: [{ path, content, written }], notes: string[], error?: string }; `written` is true when --out placed the file on disk, false when the path is the name --out would have used; exit code 0 on ok",
        stdout: "without --json or --out, the component text (or every module file, separated by `// --- file:` lines) goes to stdout and notes go to stderr",
      },
    },
    null,
    2,
  )}\n`;

// A warning is ONE line. Field paths and TODO texts come from the schema
// document (a JSON Schema key or $ref can hold a newline), and a line
// terminator inside the warning would let the document forge a second
// line ("wrote src/Evil.tsx") on the terminal. Same sanitizer the emitters
// apply to `//` comments, so the two mirrors agree.
const warn = (text: string): void => {
  stderr(lineCommentText(text));
};

const firstLine = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).split("\n")[0] ?? "";

const loadModule = async (
  inputAbs: string,
  inputAsTyped: string,
): Promise<Readonly<Record<string, unknown>>> => {
  // jiti's runtime module cache is shared across createJiti instances, so a
  // fresh instance per call did NOT give --watch a fresh module: the second
  // import after an edit returned the first run's exports (verified with a
  // probe that added an export between two loads). moduleCache: false makes
  // every load re-evaluate the input; a one-shot run pays nothing for it.
  const jiti = createJiti(import.meta.url, { moduleCache: false });
  try {
    return (await jiti.import(pathToFileURL(inputAbs).href)) as Readonly<
      Record<string, unknown>
    >;
  } catch (e) {
    throw new Error(`could not load ${inputAsTyped}: ${firstLine(e)}`);
  }
};

const warnDegradedBindings = (
  ir: FieldSpec,
  layout: Layout,
  walkerBudget: number,
  pathBudget: number,
  // A component spec (vitest/jest) is being written alongside the component.
  specRequested: boolean,
): void => {
  unaddressableFieldPaths(ir).forEach((fieldPath) => {
    warn(
      `warning: field "${fieldPath}" skipped, "." in a key is not path-addressable (see formstand docs)`,
    );
  });
  // Bindings past the library's typed-path budget degrade to in-file TODOs;
  // mirror each one on stderr so the degradation is visible at generation
  // time ("*" marks an array row index). The two layouts stop descending at
  // different frontiers, so the walk is told which one is emitting.
  overBudgetFieldPaths(ir, depthWarningFrontier(layout), pathBudget).forEach(
    (fieldPath) => {
      warn(
        `warning: path "${fieldPath}" exceeds formstand's typed FieldPath depth (${pathBudget}); emitted a TODO, raise --path-depth or bind it by hand`,
      );
    },
  );
  // Leaves the WALKER truncated (past the nesting budget) degrade to
  // string-kind placeholders whose kind may be wrong, the initialValues
  // cast keeps the file compiling, but the field needs hand attention.
  truncatedFieldPaths(ir).forEach((fieldPath) => {
    warn(
      `warning: path "${fieldPath}" exceeds the walker nesting budget (${walkerBudget}); field degraded to a placeholder, raise --max-depth or bind by hand`,
    );
  });
  // Defaults the capture guard or the emitter refused start blank despite
  // the schema's .default(), never silently.
  droppedDefaultFieldPaths(ir).forEach((fieldPath) => {
    warn(
      `warning: field "${fieldPath}" has a .default() the CLI could not capture (non-primitive, non-deterministic, or degraded field); it starts blank, seed it by hand`,
    );
  });
  // Every other walker TODO (an unsupported zod kind such as z.record, a
  // callable type, a non-string enum, ...) used to live only in the emitted
  // file, so a run that degraded a field looked clean on the terminal. The
  // truncation marker is skipped here: the walker-budget warning above
  // already names those paths with the flag that fixes them.
  todoFieldPaths(ir)
    .filter((site) => site.todo !== NESTING_LIMIT_TODO)
    .forEach((site) => {
      warn(`warning: field "${site.path}": ${site.todo}`);
    });
  // Checks the walker does not model (a regex, a multipleOf, a refine, a
  // date bound): the control and schema entry are still right, but the
  // generated spec cannot trust its sample against them, so its round trip
  // is emitted skipped (see testsEmit). Mirrored here so the skip is
  // visible without opening the spec, and only when a spec is being
  // written: without --tests nothing degrades, the component is complete.
  if (specRequested) {
    unmodeledCheckPaths(ir).forEach((site) => {
      warn(
        `warning: field "${site.path}" has checks the generator does not model (${site.checks.join(", ")}); the generated spec skips its round trip`,
      );
    });
  }
};

const runZodMode = async (
  options: CliOptions,
  template?: Template,
): Promise<number> => {
  const inputAbs = path.resolve(options.input);
  const mod = await loadModule(inputAbs, options.input);
  const fallbackName = camelCase(path.basename(inputAbs).replace(/\..*$/, ""));
  const pick = pickSchemaExport(
    mod,
    options.exportName,
    options.input,
    fallbackName.length === 0 ? "schema" : fallbackName,
  );
  if (pick.kind === "not-found") {
    stderr(`error: ${pick.message}`);
    return 1;
  }
  // Config `fields` overrides stamp the IR before any emitter runs; a bad
  // override (unknown path, non-string/enum target, missing optionsProp,
  // a span with no grid to act on) throws here, main() reports it and
  // exits 1 with nothing written.
  const ir: FieldSpec = applyFieldOverrides(
    fromZod(pick.schema, walkerBudgetOf(options)),
    options.fields,
    options.layout,
    options.columns,
    pathDepthOf(options),
  );
  warnDegradedBindings(
    ir,
    options.layout,
    walkerBudgetOf(options),
    pathDepthOf(options),
    options.tests.some((runner) => runner !== "playwright"),
  );
  const formName = options.name ?? deriveFormName(pick.exportName);
  const fromDir =
    options.out !== undefined
      ? options.layout === "module"
        ? path.resolve(options.out)
        : path.dirname(path.resolve(options.out))
      : process.cwd();
  const schemaImport: SchemaImport = {
    name: pick.exportName,
    from: moduleSpecifier(fromDir, inputAbs),
    kind: pick.importKind,
  };
  if (options.schemaOut !== undefined) {
    stderr("note: --schema-out is ignored in zod mode (the schema already exists)");
  }
  const zodTests = (componentImport: string): TestsEmission =>
    buildTests(options, {
      ir,
      formName,
      schemaImport,
      componentImport,
      asyncSchema: probeAsyncSchema(pick.schema),
    });
  if (options.layout === "module") {
    const tests = zodTests(`./${formName}`);
    emitModuleOutput(
      [
        ...emitModuleForm({
          ir,
          formName,
          schemaImport,
          ...moduleUiOf(options.ui),
          visual: visualOf(options),
          ...scaffoldFlagsOf(options),
          ...pathDepthFlagOf(options),
        }),
        ...tests.files.map((file) => ({
          path: file.name,
          content: file.content,
        })),
      ],
      options.out,
      options.force,
    );
    return 0;
  }
  const code = emitComponent(
    options.ui,
    {
      ir,
      formName,
      schemaImport,
      visual: visualOf(options),
      ...scaffoldFlagsOf(options),
      ...pathDepthFlagOf(options),
    },
    template,
  );
  if (options.out !== undefined) {
    const outAbs = path.resolve(options.out);
    const tests = zodTests(
      `./${path.basename(outAbs).replace(/\.[^.]+$/, "")}`,
    );
    const testDests = tests.files.map((file) =>
      path.join(path.dirname(outAbs), file.name),
    );
    assertWritable([outAbs, ...testDests], options.force);
    writeFile(outAbs, code);
    stderr(`wrote ${relToCwd(outAbs)}`);
    tests.files.forEach((file, i) => {
      const dest = testDests[i];
      if (dest !== undefined) {
        writeFile(dest, file.content);
        stderr(`wrote ${relToCwd(dest)}`);
      }
    });
    return 0;
  }
  emitUnwritten(`${formName}.tsx`, code);
  return 0;
};

// The generated-schema modes (--type and .json input) share everything past
// the walk: neither input carries a runtime validator, so emitZodSchema
// writes one beside the component (or it becomes the module's schema.ts).
// baseName is the walk's naming base (the type name, the selected component
// name, or the schema's title).
const runGeneratedSchemaMode = (
  options: CliOptions,
  walkedIr: FieldSpec,
  baseName: string,
  template?: Template,
): number => {
  // Same override stamping as zod mode, the config speaks IR paths, so it
  // is frontend-agnostic (the emitted zod schema source stays override-free;
  // overrides shape COMPONENTS, not validation).
  const ir = applyFieldOverrides(
    walkedIr,
    options.fields,
    options.layout,
    options.columns,
    pathDepthOf(options),
  );
  warnDegradedBindings(
    ir,
    options.layout,
    walkerBudgetOf(options),
    pathDepthOf(options),
    options.tests.some((runner) => runner !== "playwright"),
  );
  const schemaName = `${camelCase(baseName)}Schema`;
  const formName = options.name ?? deriveFormName(baseName);
  const schemaSource = emitZodSchema(ir, schemaName);
  if (options.layout === "module") {
    // The schema is a module file (schema.ts), so --schema-out has no
    // separate destination here.
    if (options.schemaOut !== undefined) {
      stderr(
        "note: --schema-out is ignored with --layout module (the schema is the module's schema.ts)",
      );
    }
    const tests = buildTests(options, {
      ir,
      formName,
      schemaImport: { name: schemaName, from: "./schema", kind: "named" },
      componentImport: `./${formName}`,
      // Generated schemas carry no refines, so they always parse sync.
      asyncSchema: false,
    });
    emitModuleOutput(
      [
        ...emitModuleForm({
          ir,
          formName,
          schemaImport: { name: schemaName, from: "./schema", kind: "named" },
          schemaSource,
          ...moduleUiOf(options.ui),
          visual: visualOf(options),
          ...scaffoldFlagsOf(options),
          ...pathDepthFlagOf(options),
        }),
        ...tests.files.map((file) => ({
          path: file.name,
          content: file.content,
        })),
      ],
      options.out,
      options.force,
    );
    return 0;
  }
  if (options.out !== undefined) {
    const outAbs = path.resolve(options.out);
    const schemaOutAbs =
      options.schemaOut !== undefined
        ? path.resolve(options.schemaOut)
        : path.join(path.dirname(outAbs), `${schemaName}.ts`);
    const schemaImport: SchemaImport = {
      name: schemaName,
      from: moduleSpecifier(path.dirname(outAbs), schemaOutAbs),
      kind: "named",
    };
    const code = emitComponent(
      options.ui,
      {
        ir,
        formName,
        schemaImport,
        visual: visualOf(options),
        ...scaffoldFlagsOf(options),
        ...pathDepthFlagOf(options),
      },
      template,
    );
    const tests = buildTests(options, {
      ir,
      formName,
      schemaImport,
      componentImport: `./${path.basename(outAbs).replace(/\.[^.]+$/, "")}`,
      // Generated schemas carry no refines, so they always parse sync.
      asyncSchema: false,
    });
    const testDests = tests.files.map((file) =>
      path.join(path.dirname(outAbs), file.name),
    );
    // Check EVERY destination before writing any.
    assertWritable([schemaOutAbs, outAbs, ...testDests], options.force);
    writeFile(schemaOutAbs, schemaSource);
    writeFile(outAbs, code);
    stderr(`wrote ${relToCwd(schemaOutAbs)}`);
    stderr(`wrote ${relToCwd(outAbs)}`);
    tests.files.forEach((file, i) => {
      const dest = testDests[i];
      if (dest !== undefined) {
        writeFile(dest, file.content);
        stderr(`wrote ${relToCwd(dest)}`);
      }
    });
    return 0;
  }
  if (options.schemaOut !== undefined) {
    // Component to stdout, but the schema still gets its requested file.
    const schemaOutAbs = path.resolve(options.schemaOut);
    const schemaImport: SchemaImport = {
      name: schemaName,
      from: moduleSpecifier(process.cwd(), schemaOutAbs),
      kind: "named",
    };
    const code = emitComponent(
      options.ui,
      {
        ir,
        formName,
        schemaImport,
        visual: visualOf(options),
        ...scaffoldFlagsOf(options),
        ...pathDepthFlagOf(options),
      },
      template,
    );
    assertWritable([schemaOutAbs], options.force);
    writeFile(schemaOutAbs, schemaSource);
    stderr(`wrote ${relToCwd(schemaOutAbs)}`);
    emitUnwritten(`${formName}.tsx`, code);
    return 0;
  }
  const schemaImport: SchemaImport = {
    name: schemaName,
    from: `./${schemaName}`,
    kind: "named",
  };
  const code = emitComponent(
    options.ui,
    {
      ir,
      formName,
      schemaImport,
      visual: visualOf(options),
      ...scaffoldFlagsOf(options),
      ...pathDepthFlagOf(options),
    },
    template,
  );
  if (output.sink === null) {
    stdout(
      [
        `// --- file: ${schemaName}.ts`,
        schemaSource,
        `// --- file: ${formName}.tsx`,
        code,
      ].join("\n"),
    );
    return 0;
  }
  emitUnwritten(`${schemaName}.ts`, schemaSource);
  emitUnwritten(`${formName}.tsx`, code);
  return 0;
};

const runTypeMode = (options: CliOptions, template?: Template): number => {
  // Pass the input as the user typed it so error messages echo it verbatim
  // (fromType resolves it internally).
  const { ir, typeName } = fromType(
    options.input,
    options.typeName,
    walkerBudgetOf(options),
  );
  return runGeneratedSchemaMode(options, ir, typeName, template);
};

const runJsonSchemaMode = (
  options: CliOptions,
  template?: Template,
): number => {
  const inputAbs = path.resolve(options.input);
  const document = ((): unknown => {
    try {
      return JSON.parse(fs.readFileSync(inputAbs, "utf8"));
    } catch (e) {
      throw new Error(`could not parse ${options.input} as JSON: ${firstLine(e)}`);
    }
  })();
  // Naming falls back to the filename when the document offers no name of
  // its own (no selected component, no title), same base the zod mode's
  // default-export path derives.
  const fallbackName = pascalCase(
    path.basename(inputAbs).replace(/\..*$/, ""),
  );
  const { ir, schemaName } = fromJsonSchema(document, {
    select: options.schema,
    maxDepth: walkerBudgetOf(options),
    source: options.input,
    fallbackName: fallbackName.length === 0 ? "Generated" : fallbackName,
  });
  return runGeneratedSchemaMode(options, ir, schemaName, template);
};

// What one --watch regeneration came to. A value, because BOTH failures are
// expected while someone is typing: `failed` is a run that reported its own
// error and returned a code, `threw` is a run that threw (a TypeScript
// syntax error, invalid JSON, a config override that no longer matches).
export type WatchRegeneration =
  | Readonly<{ kind: "regenerated" }>
  | Readonly<{ kind: "failed" }>
  | Readonly<{ kind: "threw"; message: string }>;

// One regeneration, as the watcher's callback runs it: the same run() with
// force on, since the rerun overwrites the destinations the first pass
// wrote. The watcher used to call run() directly and attach only .then():
// a thrown run left the promise rejected with nobody listening, Node
// printed the stack and the watch process exited 1 on the first half-typed
// save, while a run that RETURNED an error code survived. The throw is
// caught here, at the process edge, and handed back as the third outcome.
// Exported as the test seam: fs.watch itself never resolves.
export const regenerateWatched = async (
  options: CliOptions,
  template?: Template,
): Promise<WatchRegeneration> => {
  try {
    const code = await run({ ...options, force: true }, template);
    return code === 0 ? { kind: "regenerated" } : { kind: "failed" };
  } catch (e) {
    return { kind: "threw", message: e instanceof Error ? e.message : String(e) };
  }
};

// The stderr lines for one outcome. A thrown run prints its message the way
// main() prints any thrown error, then the same "still watching" line a
// returned failure gets, so the two failures read alike.
const watchLines = (
  outcome: WatchRegeneration,
  time: string,
): readonly string[] => {
  switch (outcome.kind) {
    case "regenerated":
      return [`regenerated (${time})`];
    case "failed":
      return ["regeneration failed; still watching"];
    case "threw":
      return [
        `error: ${outcome.message}`,
        "regeneration failed; still watching",
      ];
  }
};

// Regenerate on input change. The first run respects --force; reruns
// overwrite the destinations they themselves wrote. Watching the parent
// directory (filtered to the input's basename) survives editors that save
// via rename, which would kill a watcher on the file itself.
const runWatch = async (
  options: CliOptions,
  template?: Template,
): Promise<number> => {
  if (options.out === undefined) {
    stderr("error: --watch requires --out (regenerating to stdout repeats forever)");
    return 1;
  }
  const first = await run(options, template);
  if (first !== 0) return first;
  const inputAbs = path.resolve(options.input);
  stderr(`watching ${relToCwd(inputAbs)} (ctrl+c to stop)`);
  // A sanctioned mutable ref (like the pass tokens): debounce state for the
  // watcher callback.
  const pending: { timer: NodeJS.Timeout | undefined } = { timer: undefined };
  return new Promise<number>(() => {
    fs.watch(path.dirname(inputAbs), (_event, filename) => {
      if (filename !== null && filename !== path.basename(inputAbs)) return;
      if (pending.timer !== undefined) clearTimeout(pending.timer);
      pending.timer = setTimeout(() => {
        // regenerateWatched never rejects (a thrown run is an outcome), so
        // this promise needs no catch of its own.
        void regenerateWatched(options, template).then((outcome) => {
          watchLines(outcome, new Date().toLocaleTimeString()).forEach(stderr);
        });
      }, 80);
    });
  });
};

const run = async (
  options: CliOptions,
  template?: Template,
): Promise<number> => {
  if (!fs.existsSync(path.resolve(options.input))) {
    stderr(`error: input file not found: ${options.input}`);
    return 1;
  }
  // OpenAPI documents travel as YAML at least as often as JSON, but reading
  // them would mean a YAML dependency, named as unsupported rather than
  // silently misparsed as a TS module.
  if (/\.ya?ml$/i.test(options.input)) {
    stderr(
      "error: YAML input is not supported yet, convert it to JSON first (e.g. npx js-yaml api.yaml > api.json)",
    );
    return 1;
  }
  const jsonInput = /\.json$/i.test(options.input);
  if (!jsonInput && options.schema !== undefined) {
    stderr(
      "error: --schema selects inside a JSON Schema/OpenAPI document, so it needs a .json input (a zod export is picked with --export, a TS type with --type)",
    );
    return 1;
  }
  if (jsonInput && (options.typeName ?? options.exportName) !== undefined) {
    stderr(
      "error: --type/--export do not apply to a .json input, pick a schema in the document with --schema",
    );
    return 1;
  }
  return jsonInput
    ? runJsonSchemaMode(options, template)
    : options.typeName !== undefined
      ? runTypeMode(options, template)
      : runZodMode(options, template);
};

// The wizard's readline seam: process.stdin for answers, STDERR for
// prompts, a run that streams its component to stdout keeps that stream
// clean. The pending question races the interface's close event so a pipe
// that ends mid-interview fails loudly instead of hanging.
const readlineWizardIo = (): Readonly<{ io: WizardIo; close: () => void }> => {
  const rl = createInterface({
    input: process.stdin,
    output: process.stderr,
  });
  // NOT rl.question: it only captures lines that arrive while a question
  // is pending, and a piped `printf 'a\nb\n' | formstand-gen --wizard`
  // delivers every answer before the interview asks for it, question()
  // would drop them all and the wizard would die on "input ended". Buffer
  // every line at the edge instead; a terminal is just the slow case where
  // the queue is always empty. This mutable queue is the IO boundary the
  // pure interview (runWizard) talks to.
  const state: {
    queue: string[];
    waiting: ((line: string) => void) | undefined;
    onEnded: (() => void) | undefined;
    ended: boolean;
  } = { queue: [], waiting: undefined, onEnded: undefined, ended: false };
  rl.on("line", (line) => {
    const waiting = state.waiting;
    if (waiting === undefined) {
      state.queue.push(line);
      return;
    }
    state.waiting = undefined;
    state.onEnded = undefined;
    waiting(line);
  });
  rl.on("close", () => {
    state.ended = true;
    state.onEnded?.();
  });
  return {
    io: {
      ask: (prompt) =>
        new Promise<string>((resolve, reject) => {
          process.stderr.write(prompt);
          const buffered = state.queue.shift();
          if (buffered !== undefined) {
            resolve(buffered);
            return;
          }
          if (state.ended) {
            reject(new Error("input ended before the wizard finished"));
            return;
          }
          state.waiting = resolve;
          state.onEnded = () => {
            reject(new Error("input ended before the wizard finished"));
          };
        }),
      say: (line) => {
        stderr(line);
      },
      fileExists: (filePath) => fs.existsSync(path.resolve(filePath)),
    },
    close: () => {
      rl.close();
    },
  };
};

export const main = async (
  argv: readonly string[],
  // Test seam: a scripted WizardIo replaces the readline interface, so the
  // interview is drivable without a TTY or a child process.
  wizardIo?: WizardIo,
): Promise<number> => {
  if (argv.includes("--manifest")) {
    if (argv.length !== 1) {
      // A --json caller asked for a document, so the refusal is one too.
      const message =
        "--manifest runs alone, it describes the generator and exits";
      if (argv.includes("--json")) {
        stdout(
          `${JSON.stringify({ ok: false, files: [], notes: [], error: message } satisfies JsonRun)}\n`,
        );
        return 1;
      }
      stderr(`error: ${message}`);
      return 1;
    }
    stdout(manifest());
    return 0;
  }
  // The wizard runs ALONE: it asks everything the other flags say, and a
  // half-flags half-questions run would have two sources of truth. Checked
  // BEFORE the --json dispatch below. That dispatch strips --json and
  // re-enters main, so `--wizard --json` arrived here as a lone `--wizard`,
  // passed the old check, and started the interactive interview under a
  // caller that asked for one JSON document. Like --manifest above, a
  // --json caller gets the refusal as a document.
  if (argv.includes("--wizard") && argv.length !== 1) {
    const message =
      "--wizard runs alone, it asks everything the other flags cover";
    if (argv.includes("--json")) {
      stdout(
        `${JSON.stringify({ ok: false, files: [], notes: [], error: message } satisfies JsonRun)}\n`,
      );
      return 1;
    }
    stderr(`error: ${message}`);
    return 1;
  }
  // The JSON run wraps the ordinary one (it installs the sink, re-enters
  // main without the flag, then prints the document), so it is dispatched
  // before anything below writes to the terminal. --help stays text.
  if (argv.includes("--json") && !argv.includes("--help") && !argv.includes("-h")) {
    if (output.sink === null) return runJson(argv, wizardIo);
    // The sink is one per process. runJson re-enters main WITHOUT the flag,
    // so a --json argv while the sink is live is a second, concurrent
    // caller (a test's Promise.all, an in-process server): running it
    // plainly would pour its files into the first run's document. Refuse
    // with a document of its own instead.
    stdout(
      `${JSON.stringify({ ok: false, files: [], notes: [], error: "another --json run is in progress in this process; run them one at a time" } satisfies JsonRun)}\n`,
    );
    return 1;
  }
  // A lone --wizard: any other argument beside it was refused above.
  if (argv.includes("--wizard")) {
    const wired =
      wizardIo === undefined
        ? readlineWizardIo()
        : { io: wizardIo, close: (): void => undefined };
    try {
      const outcome = await runWizard(wired.io);
      wired.close();
      // Declining the final confirm still succeeded: the composed command
      // was the deliverable.
      return outcome.kind === "run" ? await main(outcome.argv) : 0;
    } catch (e) {
      wired.close();
      stderr(`error: ${e instanceof Error ? e.message : String(e)}`);
      return 1;
    }
  }
  const parsed = parseArgs(argv);
  switch (parsed.kind) {
    case "help":
      stdout(HELP);
      return 0;
    case "error":
      stderr(`error: ${parsed.message}`);
      stderr("run formstand-gen --help for usage");
      return 1;
    case "ok":
      try {
        const config = await loadConfig(parsed.options.config);
        const options = resolveOptions(parsed.options, config);
        if (options.template !== undefined && options.layout === "module") {
          stderr(
            "error: custom templates apply to the single-file layout only; drop --template or use --layout single",
          );
          return 1;
        }
        // The module layout's fields are pre-wired to the module's own
        // singleton, so a form prop there is decorative at best and a lie
        // at worst (the dev-mode guard existed to catch the lie). The page
        // already owns that form by importing it.
        if (options.formProp && options.layout === "module") {
          stderr(
            "error: --form-prop does not combine with --layout module, the module's form is a singleton the page already owns: import the exported instance (e.g. profileForm) and drive it directly (reset, adoptValues, handleSubmit)",
          );
          return 1;
        }
        // In the single layout --out is the component FILE. A trailing
        // separator or an existing directory used to write a file literally
        // named after the folder (or refuse to "overwrite" the folder).
        if (
          options.layout === "single" &&
          options.out !== undefined &&
          (/[\\/]$/.test(options.out) ||
            (fs.existsSync(options.out) &&
              fs.statSync(options.out).isDirectory()))
        ) {
          stderr(
            `error: --out "${options.out}" names a directory; in the single-file layout name a .tsx file (e.g. src/ProfileForm.tsx), or use --layout module to write a folder`,
          );
          return 1;
        }
        if (
          options.tests.includes("vitest") &&
          options.tests.includes("jest")
        ) {
          stderr(
            "error: --tests vitest and jest are the same component spec with different globals - pick one",
          );
          return 1;
        }
        if (options.tests.length > 0 && options.out === undefined) {
          stderr(
            "error: --tests writes spec files beside the component, so it needs --out",
          );
          return 1;
        }
        const template =
          options.template !== undefined
            ? await loadTemplate(options.template)
            : undefined;
        return options.watch
          ? await runWatch(options, template)
          : await run(options, template);
      } catch (e) {
        stderr(`error: ${e instanceof Error ? e.message : String(e)}`);
        return 1;
      }
  }
};

// npm installs bin entries as symlinks in node_modules/.bin. When Node loads
// an ESM entry through such a symlink, import.meta.url is derived from the
// *resolved* (real) file path, while process.argv[1] keeps the symlink path,
// so a raw comparison never matches and the CLI silently does nothing.
// Realpath argv[1] before comparing; if realpath fails (the path vanished, or
// permissions), fall back to the raw resolved path.
export const isInvokedAsScript = (
  argv1: string | undefined,
  moduleUrl: string,
): boolean => {
  if (argv1 === undefined) return false;
  const resolved = ((): string => {
    try {
      return fs.realpathSync(path.resolve(argv1));
    } catch {
      return path.resolve(argv1);
    }
  })();
  return pathToFileURL(resolved).href.toLowerCase() === moduleUrl.toLowerCase();
};

if (isInvokedAsScript(process.argv[1], import.meta.url)) {
  void main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
