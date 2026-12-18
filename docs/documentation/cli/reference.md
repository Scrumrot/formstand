# Command reference

```
formstand-gen <input file> [flags]
```

## Flags

| Flag | Meaning |
| --- | --- |
| `--export NAME` | which export holds the zod schema (zod mode); `default` works. Falls back to the default export, then the sole schema export |
| `--type NAME` | expand this TypeScript type or interface instead, generating the schema too |
| `--schema NAME\|#/pointer` | `.json` input: which schema to generate from, as a component schema name or a full `#/...` JSON pointer. Required when an OpenAPI document declares several component schemas. See [JSON Schema and OpenAPI inputs](#json-schema-and-openapi-inputs) |
| `--ui plain\|mui[@5\|6\|7\|9]\|shadcn\|chakra\|mantine\|antd` | output style, default `plain`. See [UI kits](./ui-kits) |
| `--layout single\|module` | one file (default) or a feature-module folder. See [Layouts](./layouts#module-layout) |
| `--sections flat\|panel\|collapsible` | section chrome, default `flat` |
| `--columns 1\|2\|3` | field columns inside each section, default `1`. Nested sections span the full row |
| `--live` | no submit scaffold; adds an `onValuesChange` prop and defaults the mode to `"onChange"`. See [`--live`](./layouts#live-forms-with-no-submit) |
| `--form-prop` | the page owns the form: adds a `form` prop and exports a `use{Name}Form()` hook. Single-file only; the module layout's form is a singleton the page imports. See [`--form-prop`](./layouts#form-prop-the-page-owns-the-form) |
| `--no-live` | turn `--live` off for this run when the config file sets `live: true`; an explicit flag always wins over the config |
| `--no-form-prop` | turn `--form-prop` off for this run when the config file sets `formProp: true` |
| `--name MyForm` | component name, default derived from the schema or type name. Must be an identifier starting with an uppercase letter (JSX reads a lowercase `<profileForm />` as a DOM tag) |
| `--out FILE` | write here instead of stdout; names the folder under `--layout module`. Parent directories are created. In the single-file layout it must name a file: a trailing separator or an existing directory is refused |
| `--schema-out FILE` | type and `.json` modes: where the generated zod schema goes, default `<schemaName>.ts` next to `--out` |
| `--max-depth N` | nesting budget before a level degrades to a string plus a TODO. Default is derived from the typed-path budget as `path budget + 2` (`11` at default flags), so path-budget degradation always wins over walker truncation. Also the recursion backstop and the bound on nested-array row extraction |
| `--path-depth N` | the typed-path budget in segments, `1` to `25` (default `9`, formstand's own). Bindings past it degrade to a TODO. Any other value is emitted as `pathDepth: N` into the form's options, so the library's `FieldPath` union widens or narrows to exactly the boundary the generator drew. See [The two depth budgets](#the-two-depth-budgets) |
| `--config FILE` | config file, default `formstand.config.{ts,mts,js,mjs}` in the working directory. See [Config](./config) |
| `--template FILE` | a custom template module for a kit formstand doesn't ship. `--layout single` only, and it overrides `--ui`. See [Templates](./templates) |
| `--tests vitest\|jest\|playwright` | emit generated specs beside the component, as a comma list. `vitest` and `jest` are the same component spec with different globals, so pick one; `playwright` adds a browser spec and needs `tests.playwright.baseURL` in the [config](./config). Store-level cases import `formstand/testing` (formstand 0.20 or newer); render cases use the config's `tests.renderWrapper`. Requires `--out` |
| `--watch` | regenerate whenever the input changes; requires `--out`; not with `--json` |
| `--json` | machine-readable run: exactly one JSON document on stdout and nothing on stderr. See [Machine-readable output](#machine-readable-output) |
| `--manifest` | print a JSON description of the generator (inputs, flags, kits, layouts, output shape) and exit; runs alone |
| `--force` | allow overwriting existing files. Under `--layout module` it also names the previous run's generated files the new run no longer writes (recognized by the generator header on their first line) with a `warning: stale: <path>` line on stderr. Nothing is deleted: a generated file is yours to edit, so removing a stale one is left to you |
| `--wizard` | ask the flag questions interactively, one at a time. Runs alone; see below |
| `--help`, `-h` | usage |

Without `--out`, code goes to stdout while notes and warnings go to stderr, so redirection stays clean. Writes are all-or-nothing: if any destination exists and `--force` isn't set, nothing is written.

## Machine-readable output

Two flags exist for agents and scripts that drive `formstand-gen` rather than read it.

`--json` runs the same generation and prints **one** JSON document on stdout, with nothing on stderr:

```json
{
  "ok": true,
  "files": [
    { "path": "src/ProfileForm.tsx", "content": "...", "written": true }
  ],
  "notes": ["warning: field \"meta\": unsupported zod type \"record\"; defaulted to string"],
  "error": "only present when ok is false"
}
```

`files` lists every file the run produced, with its full text. Under `--out` the files are written to disk as usual and `written` is `true` with the path relative to the working directory; without `--out` nothing is written, `written` is `false`, and `path` is the name `--out` would have used (`ProfileForm.tsx`, or `fields/EmailField.tsx` inside a module). `notes` holds every line that would have gone to stderr except the `wrote ...` lines, which `written: true` already states. A failed run keeps its exit code and puts the `error: ...` text in `error`. `--json` does not combine with `--watch` (a watch never ends) and leaves `--help` as text.

`--manifest` prints the generator as data and exits: `name`, `package`, `version`, the three `inputs` (zod module, TypeScript type, JSON Schema or OpenAPI document), every flag with whether it takes a value, the `ui` kits with the MUI majors, `layouts`, `sections`, `columns`, the test runners, and the shape of a `--json` document. The choice lists derive from the parser's own constants, so they cannot drift from what the flags accept.

```bash
npx formstand-gen --manifest | jq '.ui[].kit'
npx formstand-gen src/profileSchema.ts --ui mantine --json | jq -r '.files[0].content'
```

## The wizard

`formstand-gen --wizard` walks through the questions the flags answer, one at a time: which file, zod export or TS type (a `.json` input skips that question and asks `--schema` instead), which kit, which layout, section chrome, columns, name, and where to write. Enter accepts the default shown on every question, invalid answers re-ask instead of exiting, an existing output target offers `--force` on the spot, and the interview ends by printing the composed `formstand-gen` command before asking to run it, so the run is reproducible without the wizard from then on.

Three properties worth relying on. It is strictly opt-in: nothing prompts from a bare `formstand-gen` or a TTY check, so scripts and CI keep their contract. It takes the flag alone: a half-flags, half-questions run would have two sources of truth, so any other flag beside `--wizard` is an error. And every prompt writes to stderr, so a run that ends streaming the component to stdout stays cleanly pipeable; the answers can even be piped in on stdin, one per line.

## What gets generated

- **`useForm` and typed `initialValues`.** Strings start `""`, booleans `false`, numbers, dates, and enums `undefined`, nullable fields `null`, arrays `[]`. A required tuple starts with every position blank; an optional object or tuple starts `undefined` and a nullable one `null`, so a blank form does not submit a container the user never filled. Its fields still bind, and the first write creates the container.
- **Defaults are honored** when they are safe. A field wrapped in `.default()` or `.prefault()` starts at its default if the value is a JSON-serializable primitive matching the field kind: a string, a finite number, a boolean, or a declared enum option. Factory defaults are read through zod v4's resolving `defaultValue` getter, never invoked by the CLI, and only used when two reads agree, since a non-deterministic factory such as `Date.now` would break byte-reproducible output. Date, object, and array defaults have no safe source literal, and degraded fields never seed one; all of those fall back to the blank values above.
- **One bound control per field**, picked from the field's kind.
- **Nested objects** as sections, framed by `--sections`.
- **Arrays** via `useFieldArray`, with stable row keys, add and remove buttons, and a typed empty-item constant. An array of **flat object rows** (every field a scalar within the path budget, none carrying a component override) renders as a **table**: one column per row field with the label in the header (a description becomes the header's `title`), a `{Stem}Row` component per row that binds each cell from hoisted `useField` hooks and names the control through `aria-label`, a Remove column, and the array-level error plus the Add button under the table. antd's data-driven `Table` gets one cell component per column instead of a Row. Rows holding a nested object, array, union or tuple, scalar rows, and rows with an overridden field keep the card layout (one block per row), and `fields: { "crew": { layout: "cards" } }` in the [config](./config#per-array-row-layout) opts a flat array out.
- **Discriminated unions** as a discriminant select plus one conditional block per variant, bound through `useVariantField`. A required union starts as its first variant; an optional or nullable union starts **empty** and its select is clearable: the empty choice writes the whole union back to `undefined`/`null`, and picking a tag starts that variant blank. The one exception is shadcn, whose Radix select cannot hold an empty item, so there the union starts empty but cannot be re-cleared from the select. A union that is an **array's row item** generates a `{Stem}Row` component per row, bound on the row-indexed path (formstand 0.16 and newer). In the module layout a union or tuple **nested inside an object section** binds inside that section's component, at its static path, exactly as a row's union binds inside its Row; only a union at the schema root gets a section file of its own. A field name the variants declare with **different kinds of value** (`value: z.string()` in one variant, `value: z.number()` in another) is bound once per kind, as `valueText` and `valueNumber`, each pinned to its own value type, and each variant renders the control for its kind.
- **Descriptions as helper text**, from `.describe()`, `.meta({ description })`, or JSDoc in type mode. See [Descriptions](./config#descriptions-become-helper-text).
- **A submit handler and a button** disabled while submitting, unless `--live` replaces the whole scaffold with a values subscription.

## Supported schema surface

`string`, `number` and `int`, `boolean`, `date`, `enum`, unions of string literals, `object`, `array`, and `tuple`, with `.optional()`, `.nullable()`, `.default()`, and `.pipe()` unwrapped.

Bounds ride along too: `.min()` / `.max()` / `.length()` on strings and arrays, `.min()` / `.max()` / `.gt()` / `.lt()` and `.int()` (or `z.int()`) on numbers. They change no control, but the zod schema emitted for type and JSON Schema inputs carries them (`z.string().min(3).max(9)`, `z.number().int().gt(0)`, `z.array(...).min(1)`), and the generated tests derive bound cases from them. When a bound repeats, the tightest wins. TypeScript types carry no bounds, so type mode never captures any.

Tuples (`z.tuple([...])`, or `[A, B]` in type mode) render fixed positional controls at static numeric-index paths such as `coord.0` and `coord.1`, in both layouts.

Arrays nested inside array rows extract a `useFieldArray`-owning row component at **every** level, recursively, in both layouts, bounded by `--max-depth`. Each enclosing row's index threads down as a `p0`, `p1`, and so on prop, so `teams[] › members[] › phones[]` all generate. Single-file emits a child `{Stem}Rows` component with a typed `form` prop above the main component; module layout emits a `Row` and `Rows` pair per level in the section file. A nested list whose rows are flat is a table inside its parent's card, like any other flat array.

`date` fields are fully supported on formstand 0.9 and newer: plain output emits `<DateField>`, and every kit adapter binds a native date input through `dateToInputText` and `parseDateText`.

## JSON Schema and OpenAPI inputs

A `.json` input file switches the front-end: the document is read as a bare JSON Schema (the 2020-12 dialect) or an OpenAPI 3.x document, and the same pipeline runs on the result. The input carries no runtime validator, so the CLI emits a zod schema beside the component exactly as type mode does, with `--schema-out` placing it and `--layout module` making it the module's `schema.ts`.

**Selecting a schema.** A bare `--schema Name` is looked up under `#/components/schemas`, then `$defs`, then `definitions`. A full `#/...` JSON pointer reaches anything else, such as an operation's request body: `#/paths/~1orders/post/requestBody/content/application~1json/schema` (per JSON pointer rules, `~1` escapes a `/` inside a segment). An OpenAPI document with exactly one component schema needs no flag at all; with several, the error lists what is available. A bare JSON Schema file is itself the schema, so `--schema` is only needed to pick something else out of it.

**What translates.**

| Keyword | Generated |
| --- | --- |
| `type: "string"` | text field; `format: date` or `date-time` becomes a date field; `format: email`, `uri`, or `uuid` stays a text field but emits `z.email()` / `z.url()` / `z.uuid()` in the generated schema |
| `enum` of strings, `const`, `oneOf` of string consts | select carrying the options |
| `type: "number"` or `"integer"` | number field; `integer` emits `.int()` in the generated schema |
| `minLength` / `maxLength`, `minimum` / `maximum` / `exclusiveMinimum` / `exclusiveMaximum` (the 2020-12 numeric form, or draft-04's `exclusiveMinimum: true` beside `minimum`), `minItems` / `maxItems` | no control change; the generated schema carries the bound (`.min()` / `.max()`, `.gte()` / `.lte()` / `.gt()` / `.lt()`) and the generated tests derive cases from it. A non-numeric bound is ignored; a length or item-count bound that is not a non-negative integer (`maxLength: -2`) is never emitted and degrades with a TODO naming it (a string becomes the usual text stand-in, an array keeps its rows); when both the inclusive and exclusive spellings exist, the tighter wins |
| `pattern`, `multipleOf` | no control change; the generated schema carries them as `.regex(new RegExp("..."))` and `.multipleOf(n)`. A pattern JavaScript's `RegExp` refuses degrades to a TODO rather than a module that throws on load. Both are recorded as unmodeled checks, so the generated spec skips its round trip over them (the sample is built blind to them) and `--tests` warns on stderr |
| any other `format` (`ipv4`, `hostname`, `binary`, ...) | a plain text field and an unconstrained string in the generated schema (zod has no spelling for it here); recorded as an unmodeled check the same way |
| `type: "object"` with `properties` | a section; `required` sets which fields are optional |
| `type: "array"` with `items` | a `useFieldArray` row section |
| `prefixItems` | a tuple with fixed positional controls |
| `oneOf` with an OpenAPI `discriminator` | a discriminated union bound through `useVariantField`. Each branch's tag may be spelled as a `const` (3.1), a single-value `enum` (3.0), or an entry in `discriminator.mapping` keyed by the branch's `$ref`; a branch with none of these degrades with a TODO naming it |
| `allOf` of object schemas | one merged section (properties merge, `required` lists union), through `$ref` chains and branches that are themselves `allOf`. The keywords on the `allOf` site itself (`nullable`, `description`, `default`, its own `properties`) survive the merge. A single-branch `allOf` of any kind (3.0's way to put a `description` or `nullable` on a `$ref`) is that branch plus the site's keywords |
| `type: ["X", "null"]`, `nullable: true` (also beside a `$ref`, a `oneOf`, or an `anyOf`), `oneOf` with a null branch, or a `null` entry in an `enum` list | a nullable field, whichever dialect spells it; the `null` is stripped from the options |
| `default` (JSON primitives) | seeds `initialValues` **and** emits `.default(value)` in the generated schema, so a server-side parse of an omitted field defaults the way the document said (note zod's `.default()` makes the input optional) |
| `description` / `title` | helper text / the field's label |

`$ref` resolves within the document, including through `allOf` and `oneOf` branches and through chains of refs; pointer segments are percent-decoded (`#/$defs/My%20Type`) before the `~1` / `~0` unescape, and a segment indexes an array only in canonical form (`0`, `12`; `01` or an empty segment does not resolve). Both nullable dialects are honored wherever they appear, so 3.0 documents work without a dialect flag. Schema names are looked up as own keys, so `--schema constructor` reports "no schema named" rather than finding a prototype member.

**What degrades.** The same loud TODO fallback as everywhere else, mirrored on stderr: external `$ref`s, recursive `$ref`s (including an `allOf` branch that refers back to itself), objects with only `additionalProperties` or `patternProperties` (records have no fixed fields to bind), draft-07 tuples spelled as an `items` array (use `prefixItems`), multi-type arrays like `["string", "number"]`, a multi-branch `allOf` with non-object branches, an empty `enum`, `oneOf`, or `anyOf` list (no option to pick), a `pattern` that is not a JavaScript regular expression, a length or item-count bound that is not a non-negative integer, and `oneOf`/`anyOf` without a discriminator or string consts. Non-primitive `default`s start blank with a warning. Swagger 2.0 documents are refused with a conversion hint, and YAML input is refused too: convert it to JSON first (`npx js-yaml api.yaml > api.json`).

## Generated tests: `--tests`

`--tests vitest` (or `jest`, the same component spec with different globals; or `playwright`; combinable as a comma list) emits a spec **beside the component**, derived from the same schema walk, so the spec and the form cannot drift. The component spec proves the validation and submit paths in two layers: store-level cases ride [`formstand/testing`](../testing) (a blank submit reports every field a blank form cannot satisfy, including an array whose row minimum `[]` cannot meet; a valid fill round-trips `schema.parse`; each string format rejects and accepts its samples; each bounded string or number rejects a value just past its tightest edge and accepts one inside it), and a couple of render cases prove the DOM wiring by **label** through the `aria-invalid` contract. The Playwright spec drives the same flows by role and label, and is emitted only when the config supplies a base URL.

```ts
// formstand.config.ts
export default defineConfig({
  tests: {
    runners: ["vitest"],                     // the --tests default
    renderWrapper: "./test/renderWithProviders", // exports RenderWrapper
    playwright: { baseURL: "http://localhost:5173", route: "/order" },
  },
});
```

The honest edges, by design (see `cli/design/generated-tests.md`): assertions are presence-shaped, never zod's default prose; kit output without a configured `renderWrapper` emits its render cases as `it.skip` with a stderr warning (the generator never emits providers); `--live` and `--form-prop` output skips the render/browser layers with the reason in a comment; an async schema (a zod-mode async refine) emits its submit cases fully written but `it.skip`, naming the IO to stub; a check the walker does not model (`.regex()`, `.startsWith()`, `.multipleOf()`, a field or object `.refine()`, `z.date().min()`, a string format other than email/url/uuid, and the output side of a `.pipe()` that is a schema rather than a bare transform, `z.stringbool()` included) emits the round-trip case as `it.skip` with the paths and check names in a comment plus a stderr warning, since the sample was built blind to the check and the real schema would reject it (the method-form `.email()`/`.url()`/`.uuid()` are modeled like `z.email()`); a field carrying such a check keeps the rejecting half of its format or bound case and drops the accepting half, and the browser spec does not fill it; bound cases cover one edge per field (the minimum first, then the maximum, then integrality) with samples the generator can construct, so a bounded email gets its format case only, and a length or row minimum too large to write out (past 100,000 characters or 1,000 rows) gets no bound case and skips the round trip by name; a field past the path-depth budget (a depth TODO in the component) gets no case at all; the format render case runs on the first formatted field whose label is unique in the form, and is left out when there is none; and "is there an error at this path" is asserted on the error map's own keys (`expect(Object.keys(errors)).toContain("email")`), so a field named `toString` or `constructor` tests like any other. The spec regenerates **with** the component (the two are one unit), and fills go by label, so a hand-renamed label fails the spec on purpose. Specs need `--out`, and their store-level cases import `formstand/testing` (formstand 0.20+).

## How unsupported shapes degrade

The generator never emits silently broken code. Anything outside the supported subset degrades loudly, and the file still compiles.

- **Unsupported zod kinds** (unions of objects outside `z.discriminatedUnion`, records, maps, bigint, lazy, non-string literals and enums, an empty `z.enum([])`, `z.literal([])`, `z.union([])`, or `z.discriminatedUnion(key, [])`) and **unsupported type shapes** (generics, callable types and methods, the global `Function`, and every other class the TypeScript library declares, such as `RegExp`, `Set`, `Map`, `Promise`, `Error`, `File`, `URL`, and the typed arrays; `Date` is a date field, and a library interface that is only an option bag, such as `Intl.NumberFormatOptions`, walks like your own) become a text field with a `// TODO` comment naming what was skipped. A member keyed by a symbol (`[Symbol.iterator]`) is not form data and is left out; a type with no other member is a TODO. The stand-in binds through `useField` pinned to the text control's value type, because formstand's bound components type their `path` by value and would refuse the real value: the plain single-file layout renders an in-file `PlaceholderField`, the module layout and every union variant cast at the binding (`as unknown as UseFieldReturn<string | null | undefined>`). Replace the control, then drop the pin.
- **`z.coerce.*`** degrades the same way: the coerced parser accepts any input, so `z.input` is `unknown` and no typed control fits it.
- **A `z.enum` backed by a TypeScript enum** (`z.enum(Color)`, `z.nativeEnum(Color)`) keeps its select, but the plain single-file layout binds it through the raw `selectProps` builder in an in-file `EnumSelectField`: `z.input` is the enum type, and formstand's `SelectField` would check each generated option literal against it. The options are the enum's values. The module layout and the kits already bind selects that way. A `.default()` on such an enum is still seeded with the member's value, under the `as unknown as` cast on `initialValues`, because the generated file cannot name the enum. One limit: an enum whose member names equal their values (`enum Status { Active = "Active" }`) is the same object at run time as `z.enum(["Active"])`, so the generator cannot tell them apart and the plain single-file output types its options (and a seeded default, in every layout) against the enum type, which does not compile. Write that schema as `z.enum(["Active", "Pending"])`, or generate with a kit or `--layout module` and cast the seeded default by hand.
- **Non-scalar tuple elements** and a tuple's **variadic rest** (`z.tuple([...], rest)`, or `[A, ...B[]]` and `[...A[], B]` in type mode) degrade to a TODO at that position. The fixed scalar positions still generate.
- **Containers inside array rows generate** (formstand 0.17 types them): a discriminated union as the row item or as a field inside a row object, a tuple row item or row field (positions bind at static sub-indices), an array-of-arrays item, and the same shapes under nested arrays at any depth. The single-file layout extracts a child component per site that needs hooks; the module layout binds in the Row component. A **container inside a union variant** binds too (formstand 0.20): an object or tuple nested in one branch flattens to its scalar leaves, each bound as a dotted variant sub-path (`useVariantField(form, path, "billing.zip")`). An **array inside a variant** extracts a `{Stem}Rows` component on `useVariantFieldArray(form, unionPath, "lights")` (formstand 0.25), with its row leaves on the variant path and deeper lists under those rows bound the same way; a union row item's own index renames to the next hole for the extracted component, as nested lists do. What still degrades to a TODO is a **union inside a variant** (its discriminant needs a typed `useField` the variant path cannot offer), a union or tuple inside a variant array's rows, and an array every variant shares (a plain `FieldPath`, left to `useFieldArray` by hand).
- **Type mode's composite shapes.** An intersection (`A & B`) walks to the merged member set, later wins on a name collision, and a key two members type differently keeps the later type under a TODO. A union of object types sharing a string-literal key with distinct values (`CardPayment | BankPayment` on `method`) becomes the same discriminated union `z.discriminatedUnion` and OpenAPI's `discriminator` produce; a union of objects with no such key, and a union of numeric literals (`1 | 2 | 3`, the generated enum is string-only), degrade to a TODO naming the reason. An index signature beside named members keeps the members and leaves a TODO on the section (an index-signature-only type is a TODO, like `z.record`). `--type` pointed at a const or function is an error naming what it found.
- **Recursive schemas** written with zod's getter idiom, and **recursive types** (`type Tree = { left?: Tree }`, or a discriminated union with a branch that holds the union again), are cut off with a TODO rather than a stack overflow or a form the size of the depth budget. The walkers carry a seen-set (zod: schema objects; types: the declared types on the current path), plus the `--max-depth` budget as the backstop for getters that mint a fresh schema on each access and for generic instantiations. The IR is always finite.
- **Field names containing `.`** are not path-addressable in formstand, since paths split on dots. The key stays in the schema and in `initialValues`, but its binding is replaced by a TODO comment and the CLI warns on stderr.
- **Hostile names** (quotes, backticks, braces) are escaped per context. Generated output is typechecked against the real library in the CLI's own CI.
- **Keys that cannot be a variable name as written** still generate. A key that is a reserved word or a name strict code refuses to bind (`default`, `new`, `arguments`, `eval`, `undefined`) gets a trailing underscore in its variable (`const default_ = ...`). A key in another script keeps its letters in identifiers, file names and labels (`名前` gives `名前Array` and the label `名前`). A key with no letter or digit at all (`"!!!"`, an emoji) is named `Unnamed` in identifiers and file names, with a number when several meet, and its label is the key itself. A schema exported under a name the single-file component declares itself (`form`) is imported under an alias (`import { form as formSchema }`).

### The two depth budgets

`FieldPath` stops at **9 segments** by default, and an array level spends two of them (name plus row index). A binding whose full path would exceed that degrades to a TODO comment plus a warning, while the subtree is still materialized in the schema and `initialValues`. Paths exactly at the limit bind normally.

The walker's own budget is derived as the path budget plus 2, so at default flags a leaf of up to 10 segments is walked truthfully and degrades through the *path* budget, giving you a real, correctly typed subtree with a depth TODO on the binding. A leaf deeper than that, meaning 11 or more segments at default flags or past an explicit `--max-depth`, is truncated by the *walker* instead: it becomes a string-kind placeholder whose kind and flags may no longer match the schema, `initialValues` picks up an `as unknown as` cast, and the CLI prints a per-path truncation warning telling you to raise `--max-depth` or bind by hand.

`--path-depth N` moves the path budget. Every boundary the generator draws moves with it, in both layouts: which leaves bind and which degrade, the stderr warnings, the override validator, and the generated tests. The emitted form carries the same number as `createForm`'s type-level [`pathDepth`](../typed-paths#how-path-segments-are-interpreted) option (`useForm(schema, { ..., pathDepth: 12 })`, or `pathDepth: 12` in the module layout's `hooks.ts`), and every typed `form` prop (`Form<typeof schema, 12>` on child row components and under `--form-prop`) and the generated spec's own `createForm` say it too, so the library's union and the generator agree. The walker budget follows: without `--max-depth` it derives as `N + 2`, so `--path-depth 12` alone walks deep enough to bind 12-segment paths. Raising the budget is the same compile-time trade the library documents: the `FieldPath` union grows with every level, and every path-taking call in the editor pays for it, so raise it for the form that needs it rather than by default. At `9` the flag is a no-op and the output is byte-identical.
