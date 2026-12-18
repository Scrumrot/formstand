// The one word-splitting rule every casing helper (and labelFromName) shares:
// camelCase boundaries, acronym boundaries (APIKey → API | Key), and any run
// of non-alphanumeric characters as a separator.

export const capitalize = (word: string): string =>
  word.length === 0 ? word : word.charAt(0).toUpperCase() + word.slice(1);

// What separates words: any run of characters that cannot continue a
// JavaScript identifier, plus the connector punctuation that can ("_" and
// its relatives), so snake_case still splits. A word is therefore made of
// ID_Continue characters only (letters and digits of every script, and the
// combining marks that attach to them), which is exactly what the casing
// helpers below may join into a declared name.
//
// The rule used to be ASCII ([^A-Za-z0-9]+), which threw away every other
// letter: a key such as 名前 had NO words, so its identifiers were bare
// suffixes (`const Array = useFieldArray(form, "名前")`, shadowing the
// global; `const 2Row` once two such keys collided) and its label was "".
// For an ASCII name the two rules agree character for character.
const WORD_SEPARATOR = /(?:(?!\p{ID_Continue})[\s\S]|\p{Pc})+/u;

export const splitWords = (name: string): readonly string[] =>
  name
    .replace(/([\p{Ll}\p{Nd}])(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, "$1 $2")
    .split(WORD_SEPARATOR)
    .filter((part) => part.length > 0);

// Identifiers can't start with a digit, but schema keys can ("2fa",
// "2ndOwners"). Every pascalCase/camelCase result becomes a declared
// identifier somewhere (const/type/component names), so digit-leading
// results get an underscore prefix here, once, instead of at every
// emission site. Labels are unaffected: labelFromName uses splitWords
// directly. The test is "does not start an identifier" (ID_Start), not
// "starts with 0-9": a digit of another script or a combining mark is
// legal inside a name and just as illegal in front of one.
const identSafe = (name: string): string =>
  name.length === 0 || /^\p{ID_Start}/u.test(name) ? name : `_${name}`;

export const pascalCase = (name: string): string =>
  identSafe(splitWords(name).map(capitalize).join(""));

// The word a key with no letter or digit at all stands in for ("!!!", an
// emoji): it has no words, so pascalCase returns "" and every name built on
// it would be a bare suffix (`Array`, `Section`) or, once two such keys
// meet, a bare collision number (`2Row`). The stand-in is the same for
// every such key on purpose: the allocators that already separate
// "userNames" from "user_names" separate these too.
const WORDLESS_STEM = "Unnamed";

// A PascalCase result that is safe to DECLARE and to build a name or a
// file name on: never empty for a key that has characters. The empty name
// stays empty, as the callers with a fallback of their own expect.
export const pascalIdent = (name: string): string => {
  const pascal = pascalCase(name);
  return pascal.length === 0 && name.length > 0 ? WORDLESS_STEM : pascal;
};

// PascalCase → camelCase of an already-joined identifier: the one place
// the lower-first rule lives (camelCase here, codegen's camelJoin over
// path segments). No identSafe: the input is already an identifier.
export const lowerFirst = (pascal: string): string =>
  pascal.length === 0 ? pascal : pascal.charAt(0).toLowerCase() + pascal.slice(1);

export const camelCase = (name: string): string =>
  identSafe(lowerFirst(splitWords(name).map(capitalize).join("")));

// Reserved words a bare camelCase(fieldName) could collide with when used
// as a const binding (row variables in the module layout). PascalCase
// outputs can't collide, reserved words are lowercase.
const RESERVED = new Set([
  "await", "break", "case", "catch", "class", "const", "continue",
  "debugger", "default", "delete", "do", "else", "enum", "export",
  "extends", "false", "finally", "for", "function", "if", "implements",
  "import", "in", "instanceof", "interface", "let", "new", "null",
  "package", "private", "protected", "public", "return", "static",
  "super", "switch", "this", "throw", "true", "try", "typeof", "var",
  "void", "while", "with", "yield",
]);

// Names that are not reserved words (so `--name` and export-name validation
// through isReservedWord is untouched) and still must not become a const
// binding in generated code:
// - "arguments" and "eval" cannot be bound in strict code, and every module
//   is strict: `const arguments = useField(...)` is TS1215.
// - "undefined" can be bound inside a function, and the binding then
//   shadows the value every emitted `x !== undefined` check compares
//   against: one row field named "undefined" broke each of those checks in
//   its component.
const UNBINDABLE = new Set(["arguments", "eval", "undefined"]);

// A camelCase result that is safe to DECLARE (`const new` is a syntax
// error; `const new_` is not).
export const camelIdent = (name: string): string => {
  const base = camelCase(name);
  return RESERVED.has(base) || UNBINDABLE.has(base) ? `${base}_` : base;
};

// The same escape for a name that is ALREADY cased (a camelJoin over path
// segments, which must not be re-split: see codegen's camelJoin).
export const declarable = (ident: string): string =>
  RESERVED.has(ident) || UNBINDABLE.has(ident) ? `${ident}_` : ident;

export const isReservedWord = (name: string): boolean => RESERVED.has(name);

// "References" → "Reference", for the array add-button copy ("Add
// reference" reads as the action it performs; "Add references" reads like
// a bulk import). A heuristic, deliberately conservative: the common
// English plural spellings reverse cleanly, irregulars (children, people)
// and anything it cannot classify pass through unchanged, a plural
// surviving is copy polish lost, a mangled singular would be a bug. Only
// the LAST word changes ("Job Openings" → "Job Opening").
export const singularize = (label: string): string => {
  const words = label.split(" ");
  const last = words[words.length - 1] ?? "";
  const lower = last.toLowerCase();
  const singularLast = ((): string => {
    // -us/-is words (status, campus, analysis, axis) are singulars that
    // happen to end in s.
    if (
      lower.length <= 3 ||
      !lower.endsWith("s") ||
      lower.endsWith("ss") ||
      lower.endsWith("us") ||
      lower.endsWith("is")
    ) {
      return last;
    }
    if (lower.endsWith("ies")) return `${last.slice(0, -3)}y`;
    // boxes/batches/addresses; the stem check keeps "notes"/"phones" on
    // the plain strip-the-s path below.
    if (
      lower.endsWith("es") &&
      /(?:s|x|z|ch|sh)$/.test(lower.slice(0, -2))
    ) {
      return last.slice(0, -2);
    }
    return last.slice(0, -1);
  })();
  return [...words.slice(0, -1), singularLast].join(" ");
};
