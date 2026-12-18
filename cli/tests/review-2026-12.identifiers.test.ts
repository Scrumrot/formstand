import { describe, expect, it } from "vitest";
import {
  camelCase,
  camelIdent,
  pascalCase,
  pascalIdent,
  splitWords,
} from "../src/casing";
import { labelFromName } from "../src/ir";
import { freshTmpDir } from "./helpers";
import {
  type Kit,
  type ReviewCase,
  emitModule,
  emitSingle,
  kitDiagnostics,
} from "./review-2026-12.helpers";
import {
  collidingUnionsSchema,
  form,
  globalNamesSchema,
  localNamedContainersSchema,
  optionalDefaultUnionSchema,
  restrictedNamesSchema,
  restrictedVariantSchema,
  sectionLocalsSchema,
  symbolKeysSchema,
  unicodeArraySchema,
  unicodeDiscriminantSchema,
  unicodeTwoArraysSchema,
} from "./fixtures/review202612Schemas";

// December 2026 review, identifiers: schema keys that became a declared
// name the file could not declare (a strict-mode restricted binding, an
// empty identifier, a digit-leading one, a duplicate, or a shadow of a
// local the same component already owns).

const restrictedNames: ReviewCase = {
  schemaName: "restrictedNamesSchema",
  schema: restrictedNamesSchema,
};
const restrictedVariant: ReviewCase = {
  schemaName: "restrictedVariantSchema",
  schema: restrictedVariantSchema,
};
const globalNames: ReviewCase = {
  schemaName: "globalNamesSchema",
  schema: globalNamesSchema,
};
const localNamedContainers: ReviewCase = {
  schemaName: "localNamedContainersSchema",
  schema: localNamedContainersSchema,
};
const unicodeArray: ReviewCase = {
  schemaName: "unicodeArraySchema",
  schema: unicodeArraySchema,
};
const unicodeTwoArrays: ReviewCase = {
  schemaName: "unicodeTwoArraysSchema",
  schema: unicodeTwoArraysSchema,
};
const unicodeDiscriminant: ReviewCase = {
  schemaName: "unicodeDiscriminantSchema",
  schema: unicodeDiscriminantSchema,
};
const symbolKeys: ReviewCase = {
  schemaName: "symbolKeysSchema",
  schema: symbolKeysSchema,
};
const optionalDefaultUnion: ReviewCase = {
  schemaName: "optionalDefaultUnionSchema",
  schema: optionalDefaultUnionSchema,
};
const formExport: ReviewCase = { schemaName: "form", schema: form };
const collidingUnions: ReviewCase = {
  schemaName: "collidingUnionsSchema",
  schema: collidingUnionsSchema,
};
const sectionLocals: ReviewCase = {
  schemaName: "sectionLocalsSchema",
  schema: sectionLocalsSchema,
};

const KITS: readonly Kit[] = ["plain", "mui"];

// Both layouts of one case in one directory; the caller typechecks every
// group of a kit as one program.
const bothLayouts = (kit: Kit, testCase: ReviewCase, dir: string) => {
  const single = emitSingle(kit, testCase, dir);
  const mod = emitModule(kit, testCase, dir);
  return { single, mod, files: [single.file, ...mod.written] };
};

describe.each(KITS)("restricted and shadowing names (%s)", (kit) => {
  const dir = freshTmpDir(`review-2026-12-identifiers-names-${kit}`);
  const names = bothLayouts(kit, restrictedNames, dir);
  const variant = bothLayouts(kit, restrictedVariant, dir);
  const globals = bothLayouts(kit, globalNames, dir);
  const containers = bothLayouts(kit, localNamedContainers, dir);

  // B1. Row fields named `arguments` and `eval` emitted
  // `const arguments = useField(form, ...)` and `const eval = ...`: a
  // module is strict code, where neither name may be bound (TS1215). The
  // module layout emitted the same for a union's variant fields
  // (`const arguments = useGenVariantField("call", "arguments")`).
  it("arguments and eval bind under an escaped name", () => {
    const sources = [
      names.single.code,
      variant.single.code,
      ...names.mod.files.map((file) => file.content),
      ...variant.mod.files.map((file) => file.content),
    ];
    sources.forEach((source) => {
      expect(source).not.toMatch(/\bconst (arguments|eval) =/);
    });
    expect(names.mod.content("sections/CallsSection.tsx")).toContain(
      "const arguments_ =",
    );
    expect(variant.mod.content("sections/CallSection.tsx")).toContain(
      "const eval_ =",
    );
  });

  // The same sweep over every global the emitted file reads and every
  // local its components declare (form, index, row, dirty, valid, ...),
  // as row fields, as variant fields and as container keys. Before the
  // fix `const undefined = useField(...)` shipped for a row field named
  // `undefined` (TS2397), an optional union keyed `form` shipped
  // `const form = useField(form, "form")`, and the module sections
  // redeclared their own locals (see the section-locals case below).
  it("every case typechecks in both layouts", () => {
    expect(
      kitDiagnostics(
        kit,
        [
          ...names.files,
          ...variant.files,
          ...globals.files,
          ...containers.files,
        ],
        dir,
      ),
    ).toEqual([]);
  });
});

describe("casing: keys outside ASCII keep their letters", () => {
  // B2. splitWords dropped every non-ASCII character, so a key like 名前
  // had NO words: every identifier derived from it was just the suffix
  // (`const Array = useFieldArray(form, "名前")`, shadowing the global) and
  // its label was the empty string.
  it("splits on Unicode letters and digits", () => {
    expect(splitWords("名前")).toEqual(["名前"]);
    expect(splitWords("straße_größe")).toEqual(["straße", "größe"]);
    expect(splitWords("prénomDuClient")).toEqual(["prénom", "Du", "Client"]);
    expect(pascalCase("名前")).toBe("名前");
    expect(camelCase("Élan vital")).toBe("élanVital");
    expect(labelFromName("名前")).toBe("名前");
    expect(labelFromName("código_postal")).toBe("Código Postal");
  });

  it("leaves ASCII keys exactly as before", () => {
    expect(splitWords("APIKey")).toEqual(["API", "Key"]);
    expect(splitWords("first_name-2")).toEqual(["first", "name", "2"]);
    expect(pascalCase("2ndOwners")).toBe("_2ndOwners");
    expect(camelCase("user_names")).toBe("userNames");
    expect(labelFromName("firstName")).toBe("First Name");
    expect(camelIdent("new")).toBe("new_");
  });

  // An identifier may not START with a digit of any script or with a
  // combining mark, though both are legal later in the name.
  it("prefixes a name that starts with a non-ASCII digit or a combining mark", () => {
    expect(pascalCase("٣abc")).toBe("_٣abc");
    expect(camelCase("\u0301abc")).toBe("_\u0301abc");
  });

  // A key with no letter or digit at all (punctuation, emoji) has no
  // words. pascalIdent, which every name built on a key goes through,
  // falls back to a fixed word, and the label falls back to the key
  // itself, so neither comes out empty.
  it("gives a wordless key a non-empty identifier stem and label", () => {
    expect(pascalIdent("!!!")).toBe("Unnamed");
    expect(pascalIdent("\u{1F600}")).toBe("Unnamed");
    expect(pascalIdent("first_name")).toBe("FirstName");
    expect(labelFromName("!!!")).toBe("!!!");
    expect(labelFromName("\u{1F600}")).toBe("\u{1F600}");
  });

  // The plain casing helpers still return "" for a name with no words: the
  // CLI's form-name fallback ("GeneratedForm") and the binding sites'
  // own fallbacks ("value", "kind") read that.
  it("keeps pascalCase and camelCase empty for a wordless or empty name", () => {
    expect(pascalCase("")).toBe("");
    expect(camelCase("")).toBe("");
    expect(pascalCase("$")).toBe("");
    expect(pascalIdent("")).toBe("");
  });

  // B1. Bindings a module cannot declare, or that shadow a value every
  // emitted check reads.
  it("escapes arguments, eval and undefined as it does reserved words", () => {
    expect(camelIdent("arguments")).toBe("arguments_");
    expect(camelIdent("eval")).toBe("eval_");
    expect(camelIdent("undefined")).toBe("undefined_");
    expect(camelIdent("delete")).toBe("delete_");
    expect(camelIdent("argumentsList")).toBe("argumentsList");
  });
});

describe.each(KITS)("non-ASCII and wordless keys (%s)", (kit) => {
  const dir = freshTmpDir(`review-2026-12-identifiers-unicode-${kit}`);
  const one = bothLayouts(kit, unicodeArray, dir);
  const two = bothLayouts(kit, unicodeTwoArrays, dir);
  const discriminant = bothLayouts(kit, unicodeDiscriminant, dir);
  const symbols = bothLayouts(kit, symbolKeys, dir);

  // B2. Two such arrays collided on the empty stem, and the collision
  // suffix became the whole name: `const 2Row = ({` and `<2Row` (26
  // diagnostics). A union discriminant named 種類 emitted
  // `const  = useGenField("pay.種類");` in the module layout.
  it("typechecks in both layouts", () => {
    expect(
      kitDiagnostics(
        kit,
        [...one.files, ...two.files, ...discriminant.files, ...symbols.files],
        dir,
      ),
    ).toEqual([]);
  });

  it("names the array after its key and labels it", () => {
    expect(one.single.code).toContain('const 名前Array = useFieldArray(form, "名前");');
    expect(one.single.code).not.toMatch(/\bconst Array\b/);
    expect(one.single.code).toContain('{"名前"}');
    expect(one.single.code).not.toContain('{""}');
    expect(one.mod.files.map((file) => file.path)).toContain(
      "sections/名前Section.tsx",
    );
  });

  it("never emits an empty or digit-leading identifier, or an empty label", () => {
    const sources = [one, two, discriminant, symbols].flatMap((out) => [
      out.single.code,
      ...out.mod.files.map((file) => file.content),
    ]);
    sources.forEach((source) => {
      expect(source).not.toMatch(/\b(const|type)\s+=/);
      expect(source).not.toMatch(/\b(const|type) [0-9]/);
      expect(source).not.toMatch(/<[0-9]/);
      expect(source).not.toContain('{""}');
      expect(source).not.toContain('label={""}');
    });
  });

  // File names: unique without regard to case, never just a suffix.
  it("writes distinct, non-empty module file names", () => {
    [one, two, discriminant, symbols].forEach((out) => {
      const paths = out.mod.files.map((file) => file.path);
      const folded = paths.map((filePath) => filePath.toLowerCase());
      expect(new Set(folded).size).toBe(paths.length);
      paths.forEach((filePath) => {
        expect(filePath).not.toMatch(/(^|\/)(Section|Field|use)?[0-9]*\.tsx?$/);
      });
    });
  });
});

describe.each(KITS)("colliding hoisted bindings (%s)", (kit) => {
  const dir = freshTmpDir(`review-2026-12-identifiers-collide-${kit}`);
  const optionalDefault = bothLayouts(kit, optionalDefaultUnion, dir);
  const exportedForm = bothLayouts(kit, formExport, dir);
  const unions = bothLayouts(kit, collidingUnions, dir);
  const locals = bothLayouts(kit, sectionLocals, dir);

  // B3. An optional union keyed `default` hoisted its whole-union hook as
  //   const default = useField(form, "default");
  // B4. A schema exported as `form` emitted
  //   import { form } from "../schema"
  //   const form = useForm(form, { initialValues, mode: "onBlur" });
  // B5. Unions `a_b` and `aB` with discriminant `k` both emitted
  //   const aBK = useField(...)
  // B6. Module sections emitted `const valid = useGenVariantField("status",
  // "valid")` beside their own `const { dirty, valid } = useStatusSection()`
  // and `heading` prop.
  it("typechecks in both layouts", () => {
    expect(
      kitDiagnostics(
        kit,
        [
          ...optionalDefault.files,
          ...exportedForm.files,
          ...unions.files,
          ...locals.files,
        ],
        dir,
      ),
    ).toEqual([]);
  });

  it("the optional union keyed default binds under an escaped name", () => {
    expect(optionalDefault.single.code).not.toMatch(/\bconst default\b/);
    expect(optionalDefault.single.code).toContain(
      'const default_ = useField(form, "default");',
    );
  });

  it("a schema exported as form is imported under an alias", () => {
    expect(exportedForm.single.code).toContain("import { form as formSchema } from");
    expect(exportedForm.single.code).toContain("useForm(formSchema, {");
    expect(exportedForm.single.code).toContain(
      "type FormValues = z.input<typeof formSchema>;",
    );
  });

  it("two unions with one camel-cased stem get distinct discriminant vars", () => {
    const declared = [
      ...unions.single.code.matchAll(/const (\w+) = useField\(form, "(?:a_b|aB)\.k"\)/g),
    ].map((match) => match[1]);
    expect(declared).toHaveLength(2);
    expect(new Set(declared).size).toBe(2);
  });

  it("a section's own locals are never redeclared by a variant binding", () => {
    const section = locals.mod.content("sections/StatusSection.tsx");
    expect(section).not.toMatch(/const (valid|dirty|heading) = use/);
    expect(section).toContain(
      'const valid2 = useSectionLocalsVariantField("status", "valid");',
    );
    expect(section).toContain(
      'const heading2 = useSectionLocalsVariantField("status", "heading");',
    );
    // The discriminant named "valid" steps aside as well.
    expect(locals.mod.content("sections/ModeSection.tsx")).toContain(
      'const valid2 = useSectionLocalsField("mode.valid");',
    );
  });
});
