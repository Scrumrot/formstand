import { capitalize, splitWords } from "./casing";

// The intermediate representation both frontends (zod runtime walk, TS
// compiler API walk) produce and all code emitters consume.

// A per-field override, resolved from formstand.config.ts `fields` by
// applyFieldOverrides (see ./overrides) and stamped onto the matched leaf.
// Two independent axes share the block: `component` swaps the control
// ("autocomplete" is the only flavor today, free text with suggestions;
// strict select-from-list remains the enum/Select path), `span` places the
// field in its section's multi-column grid. An override may carry either
// or both.
export type FieldOverrideSpec = Readonly<{
  // "autocomplete": free text with suggestions (strict select-from-list
  // remains the enum/Select path). "textarea": multi-line free text, the
  // binding is unchanged, only the control widens (a span: "full" cover
  // letter rendered as a one-line input was the dogfooding gap).
  component?: "autocomplete" | "textarea";
  // Present when the generated component takes a `{name}: readonly string[]`
  // prop feeding the suggestions (required for plain string fields, no
  // other options source exists; optional for enums, where it REPLACES the
  // baked-in enum values). The name is already collision-resolved.
  optionsPropName?: string;
  // How many of the section's columns the field occupies ("full" = the
  // whole row; a number at or past the column count clamps to full at emit
  // time). Stamped raw, the emitters know the column count, the config
  // does not. Validated loudly against placements that cannot work (root
  // fields, array rows, 1-column forms, see applyFieldOverrides).
  span?: number | "full";
  // On an ARRAY of objects: how its rows render, a table (the default
  // wherever the rows are flat, see ./tables) or the older cards. The
  // one override that lands on a container rather than a leaf.
  layout?: "table" | "cards";
}>;

export type SharedSpecProps = Readonly<{
  optional: boolean;
  nullable: boolean;
  // Set when the source construct wasn't representable, emitters surface it
  // as a `// TODO: ...` comment next to the generated fallback.
  todo?: string;
  // Check kinds the walker met on this node and does NOT model (zod mode
  // only): a regex, a string format outside StringFormat, multipleOf, a
  // refine, a date bound. The control and the emitted schema are still
  // right as far as the IR knows, but the generated spec's round trip
  // parses its sample with the REAL schema, and a sample built blind to
  // the check fails it, so the spec skips that case over these paths and
  // the CLI mirrors them on stderr. Names are zod's own check discriminants
  // ("regex", "multiple_of", "custom"), string formats by their format
  // name ("ipv4"). Absent means every check present was modeled.
  unmodeledChecks?: readonly string[];
  // The runtime value of a `.default()` / `.prefault()` wrapper. Zod mode
  // only, TS types can't carry runtime defaults, so fromType never sets it.
  // emitInitialValues seeds the field with it when it is a JSON-serializable
  // primitive matching the field kind (string / finite number / boolean /
  // declared enum option); anything else (dates, objects, arrays) keeps the
  // blank-form behavior.
  defaultValue?: unknown;
  // Set when a `.default()` / `.prefault()` wrapper existed but the capture
  // guard refused its value (a function-valued resolved default, a
  // non-deterministic factory whose two reads disagreed, or a throwing
  // getter). Refusals decided later, at emit time (kind mismatch, todo
  // fallback), are detected off `defaultValue` instead, see codegen's
  // droppedDefaultFieldPaths, which mirrors both as stderr warnings.
  droppedDefault?: true;
  // Human helper text for the field, captured from zod's `.describe()` /
  // `.meta({ description })` (one registry store in zod v4, see fromZod's
  // capture note for the wrapper-precedence rule) or, in type mode, from the
  // member's leading JSDoc description. Emitters surface it in each kit's
  // helper-text slot; where the kit shares one slot with the error line, the
  // error wins while present.
  description?: string;
  // Set by applyFieldOverrides when formstand.config.ts `fields` names this
  // leaf: the emitters swap the kind's default control for the override's
  // component. Present on string/enum leaves (component, span) and on
  // arrays of objects (layout), validated loudly.
  override?: FieldOverrideSpec;
}>;

export type NamedField = Readonly<{
  name: string;
  label: string;
  spec: FieldSpec;
}>;

// One branch of a discriminated union at a field position: `tag` is the
// literal discriminant value ("card"), `label` its title-cased form, and
// `fields` the branch's fields EXCLUDING the discriminant key (that binds
// with a plain field; the branch fields bind with useVariantField).
export type UnionVariant = Readonly<{
  tag: string;
  label: string;
  fields: readonly NamedField[];
}>;

// The three top-level zod string formats the generated schema can carry
// (z.email() / z.url() / z.uuid()). The control stays a plain text input
// either way, a format is a validation concern, not a widget choice, so
// only emitZodSchema consumes this. Set by fromJsonSchema (JSON Schema
// `format`) and captured by fromZod from the top-level format schemas, so
// the emitted validator round-trips; fromType never sets it (TS types
// carry no formats).
export type StringFormat = "email" | "url" | "uuid";

// Bound metadata captured from zod checks / JSON Schema keywords (the
// TS-type front-end never sets them - types carry no bounds). Consumed by
// emitZodSchema (round-tripping generated validators) and the generated
// tests (bound and array-minimum cases); absent means unconstrained.
export type StringChecks = Readonly<{
  minLength?: number;
  maxLength?: number;
  // A JSON Schema `pattern`, as written, already verified to compile under
  // JavaScript's RegExp by the walker that set it. Emitted as
  // `.regex(new RegExp(<source>))`; the generated tests never sample it (the
  // node also lists "pattern" under unmodeledChecks, so the spec's round
  // trip is skipped), and no control changes. JSON Schema mode only: zod
  // mode never re-emits its schema, and types carry no patterns.
  regex?: string;
}>;

export type NumberChecks = Readonly<{
  min?: number;
  max?: number;
  // zod's .gt()/.lt(): the bound itself is illegal.
  minExclusive?: true;
  maxExclusive?: true;
  int?: true;
  // A JSON Schema `multipleOf`, emitted as `.multipleOf(n)`. Same stance as
  // `regex`: carried into the validator, not sampled by the tests.
  multipleOf?: number;
}>;

export type ArrayChecks = Readonly<{
  minLength?: number;
  maxLength?: number;
}>;

export type FieldSpec =
  | (SharedSpecProps &
      Readonly<{ kind: "string"; format?: StringFormat; checks?: StringChecks }>)
  | (SharedSpecProps & Readonly<{ kind: "number"; checks?: NumberChecks }>)
  | (SharedSpecProps & Readonly<{ kind: "boolean" }>)
  | (SharedSpecProps & Readonly<{ kind: "date" }>)
  // `tsEnum` marks a z.enum / z.nativeEnum fed a TypeScript enum object
  // (entries whose keys differ from their values): the options are the
  // enum's VALUES, which the runtime accepts, but z.input is the enum
  // TYPE, so a `"red"` literal is not assignable to it. Emitters that
  // type an option list against the field (the library's SelectField)
  // must bind such a field through the raw select builder instead. Zod
  // mode only: type mode and JSON Schema generate a fresh z.enum([...]).
  | (SharedSpecProps &
      Readonly<{ kind: "enum"; options: readonly string[]; tsEnum?: true }>)
  | (SharedSpecProps &
      Readonly<{ kind: "object"; fields: readonly NamedField[] }>)
  | (SharedSpecProps &
      Readonly<{ kind: "array"; item: FieldSpec; checks?: ArrayChecks }>)
  // A fixed-arity, heterogeneous positional list (z.tuple / [A, B]). Each
  // element binds at a static numeric-index path (`coord.0`, `coord.1`),
  // unlike an array's variable-length dynamic rows.
  | (SharedSpecProps &
      Readonly<{ kind: "tuple"; elements: readonly FieldSpec[] }>)
  | (SharedSpecProps &
      Readonly<{
        kind: "union";
        discriminant: string;
        variants: readonly UnionVariant[];
      }>);

// "firstName" / "first_name" / "first-name" / "APIKey" → "First Name" etc.
// (One splitting rule for the whole CLI, see ./casing.)
//
// A name with no letter or digit at all ("!!!", an emoji) has no words; its
// label is the name itself, because an empty label renders a control with
// no accessible name (`label={""}`, `<h3>{""}</h3>`).
export const labelFromName = (name: string): string => {
  const words = splitWords(name);
  return words.length === 0 ? name : words.map(capitalize).join(" ");
};
