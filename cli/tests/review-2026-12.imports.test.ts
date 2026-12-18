import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { emitTemplateForm } from "../src/codegen";
import { fromZod } from "../src/fromZod";
import { applyFieldOverrides, parseFieldOverrides } from "../src/overrides";
import { defineTemplate } from "../src/template";
import { freshTmpDir, mantineStubPaths, typecheckDiagnostics } from "./helpers";
import {
  ALL_KITS,
  KITS_ONLY,
  type Kit,
  type ReviewCase,
  emitModule,
  emitSingle,
  kitDiagnostics,
  schemaImportFor,
} from "./review-2026-12.helpers";
import {
  tableDegradedSchema,
  textareaOnlySchema,
} from "./fixtures/review202612Schemas";

// December 2026 review, imports and usage gates: schemas whose ONLY use of a
// helper sat behind a gate that looked at something else, so the emitted
// file referenced a name it never imported. Each case is the smallest such
// schema; a sibling of the "usual" kind masked every one of them.

const textareaOnly: ReviewCase = {
  schemaName: "textareaOnlySchema",
  schema: textareaOnlySchema,
  overrides: { bio: { component: "textarea" } },
};

const tableDegraded: ReviewCase = {
  schemaName: "tableDegradedSchema",
  schema: tableDegradedSchema,
};

// One program per kit holds every case's single-file form and module, so
// each kit pays for one ts.createProgram.
const programFor = (kit: Kit) => {
  const dir = freshTmpDir(`review-2026-12-imports-${kit}`);
  const textareaSingle = emitSingle(kit, textareaOnly, dir);
  const textareaModule = emitModule(kit, textareaOnly, dir);
  const tableSingle = emitSingle(kit, tableDegraded, dir);
  const tableModule = emitModule(kit, tableDegraded, dir);
  return {
    dir,
    textareaSingle,
    textareaModule,
    tableSingle,
    tableModule,
    files: [
      textareaSingle.file,
      ...textareaModule.written,
      tableSingle.file,
      ...tableModule.written,
    ],
  };
};

describe.each(ALL_KITS)("imports and gates compile (%s)", (kit) => {
  const program = programFor(kit);

  // A. A schema whose only leaf is a textarea override. The kits emitted
  // `BoundTextareaField = ({ form, path, label }: BoundFieldProps) => {
  // const field = useField(form, path);` with no import of useField,
  // BoundFieldProps or UseFieldReturn (plus the kit's own error helper and
  // label parts), because the shared "is there any leaf" gate did not count
  // a textarea. The module layout wrote no adapter file at all, so
  // fields/BioField.tsx failed on `from "../adapter"`.
  //
  // E1. A tabular row with a degraded column. Plain emitted
  // `as unknown as UseFieldReturn<string | null | undefined>` for the
  // column's binding without importing the type; the five kits import it
  // for their adapters anyway.
  it("textarea-only and degraded-table-column outputs typecheck", () => {
    expect(kitDiagnostics(kit, program.files, program.dir)).toEqual([]);
  });

  it("the textarea-only form still renders the textarea control", () => {
    expect(program.textareaSingle.code).toContain(
      kit === "plain" ? "<textarea" : "BoundTextareaField",
    );
  });
});

describe("textarea-only module layout writes the adapter the field imports", () => {
  it.each(KITS_ONLY)("%s", (kit) => {
    const dir = freshTmpDir(`review-2026-12-textarea-adapter-${kit}`);
    const out = emitModule(kit, textareaOnly, dir);
    const field = out.files.find((file) => file.path.startsWith("fields/"));
    expect(field?.content).toContain(`from "../adapter"`);
    expect(
      out.files.some((file) => /^adapter\.tsx?$/.test(file.path)),
    ).toBe(true);
  });
});

describe("textarea-only schema through --template", () => {
  // The template path wraps each leaf in a Bound component like the kits
  // do, and gated its `BoundFieldProps` type and `useField` import on the
  // same leaf-usage test: both names were emitted unimported.
  it("typechecks", () => {
    const dir = freshTmpDir("review-2026-12-textarea-template");
    const template = defineTemplate({
      name: "mantine",
      imports: [{ from: "@mantine/core", names: ["TextInput"] }],
      leaf: {
        string: ({ label, bind }) =>
          `<TextInput label={${label}} {...${bind}} />`,
      },
    });
    const code = emitTemplateForm(template, {
      ir: applyFieldOverrides(
        fromZod(textareaOnlySchema),
        parseFieldOverrides({ bio: { component: "textarea" } }, "test"),
        "single",
        1,
      ),
      formName: "TextareaTemplateForm",
      schemaImport: schemaImportFor(dir, "textareaOnlySchema"),
    });
    const file = path.join(dir, "TextareaTemplateForm.tsx");
    fs.writeFileSync(file, code, "utf8");
    expect(typecheckDiagnostics([file], mantineStubPaths)).toEqual([]);
  });
});

describe("degraded table column (plain)", () => {
  it("imports the UseFieldReturn type its pin names", () => {
    const dir = freshTmpDir("review-2026-12-table-degraded-plain");
    const { code } = emitSingle("plain", tableDegraded, dir);
    expect(code).toContain("as unknown as UseFieldReturn<");
    expect(code).toMatch(/type UseFieldReturn,/);
  });
});
