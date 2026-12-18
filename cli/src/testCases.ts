import {
  type FieldSpec,
  type NamedField,
  type StringFormat,
} from "./ir";
import { FORMSTAND_PATH_DEPTH, isScalarSpec, overDepthBudget } from "./depth";
import { propKey, q } from "./codegen";

// The generated-tests case IR (see cli/design/generated-tests.md): one
// walk of the FieldSpec IR produces a plan every runner emits from. The
// plan derives only what the IR actually carries, kinds, optionality,
// formats, enum options, defaults, and (since the check-metadata
// enrichment) string/number/array bounds, but NOT authored messages, so
// it holds:
//
// - requiredPaths: fields a BLANK form fails on. That is narrower than
//   "not optional": a bare z.string() accepts the seeded "", and a
//   required boolean accepts the seeded false, so only numbers, dates,
//   and enums (seeded undefined), formatted strings ("" is not an email),
//   strings with a minimum length, and arrays with a minimum length (the
//   blank form holds no rows) start invalid.
// - formatChecks: the three string formats, each with a rejecting and a
//   passing sample.
// - boundChecks: one rejecting and one passing sample per bounded string
//   or number (a value just past the tightest edge, and one inside it).
// - validValues: a nested literal the whole schema parses, for the
//   submit-valid round trip (asserted against schema.parse of the same
//   literal, so transforms and defaults need no prediction). Bounds shape
//   the literal: strings repeat to the minimum length, numbers sit at the
//   lower edge, arrays carry the minimum row count.
// - label plans for the render and browser layers: fills go BY LABEL,
//   which is what the generated markup associates for a11y, so the spec
//   asserts what users see, and a hand-renamed label breaks it loudly.
//
// Walk boundaries: subtrees under arrays, tuples-with-container-elements,
// and unions contribute no cases (a blank form holds no rows, and union
// variant requiredness depends on the seeded discriminant); depth-TODO
// and unaddressable fields are skipped like every other emitter.

export type RequiredCase = Readonly<{ path: string; label: string }>;

// `good` is absent when the field carries a check the walker does not
// model (see SharedSpecProps.unmodeledChecks): the passing sample is built
// blind to that check, so asserting it is accepted is a claim the plan
// cannot back. The rejecting half stays, a value the modeled bound or
// format refuses is refused whatever else the field checks.
export type FormatCase = Readonly<{
  path: string;
  label: string;
  format: StringFormat;
  bad: string;
  good?: string;
}>;

export type LabelFill = Readonly<{
  label: string;
  // What to type into the control (always a string, these drive DOM
  // change events).
  text: string;
}>;

// One bound probe per bounded string/number: `bad` sits just past the
// tightest edge (the minimum first, then the maximum, then integrality),
// `good` is the field's valid sample. Both are SOURCE literals, a number
// case fills the store with a number, a string case with a string, and
// `reason` names the edge for the case title ("shorter than 3 characters").
// `good` is absent under an unmodeled check, as on FormatCase.
export type BoundCase = Readonly<{
  path: string;
  label: string;
  reason: string;
  bad: string;
  good?: string;
}>;

export type GeneratedTestPlan = Readonly<{
  requiredPaths: readonly RequiredCase[];
  // Arrays whose minimum row count a blank form ([]) cannot meet. Kept
  // apart from requiredPaths because no single labeled control carries
  // the array-level error, so they never qualify as firstInvalidLabel.
  arrayMinPaths: readonly RequiredCase[];
  formatChecks: readonly FormatCase[];
  boundChecks: readonly BoundCase[];
  // The one format check the RENDER layer drives: the first whose label a
  // single control carries. The case finds its control by label, and with
  // shipping.email and billing.email both labeled "Email" the query threw
  // "Found multiple elements" before any assertion ran. Undefined when no
  // formatted field has a label of its own: no render case is emitted.
  renderFormatCheck: FormatCase | undefined;
  // Source text of the valid-values literal (nested object).
  validValues: string;
  // Paths whose length or row bound validValues does NOT satisfy, because
  // no sample was built for it: a minimum past the sample caps, or a bound
  // that is not a non-negative integer (see countable). The spec skips its
  // round trip over them by name, as it does over degraded leaves. "*"
  // marks an array row, "(root)" the schema itself.
  unsampledPaths: readonly string[];
  // Text-shaped, label-reachable fills for the render/browser layers
  // (labels deduped: a repeated label is dropped rather than guessed at).
  labelFills: readonly LabelFill[];
  // The first blank-invalid control reachable by a unique label, the
  // render/browser "blank submit flags it" case; undefined skips it.
  firstInvalidLabel: string | undefined;
}>;

const FORMAT_SAMPLES: Readonly<
  Record<StringFormat, Readonly<{ bad: string; good: string }>>
> = {
  email: { bad: "not-an-email", good: "tim@example.com" },
  url: { bad: "not-a-url", good: "https://example.com/" },
  uuid: {
    bad: "not-a-uuid",
    good: "3f2f9b0e-8c1d-4c62-9f7a-1b2c3d4e5f60",
  },
};

type StringSpec = Extract<FieldSpec, { kind: "string" }>;
type NumberSpec = Extract<FieldSpec, { kind: "number" }>;

// The plain-string sample: "filled" when nothing bounds it, otherwise
// "filled" stretched or cut to sit inside [minLength, maxLength]. A
// formatted string keeps its format sample regardless, a bound on an
// email is almost always satisfied by the sample, and no padding rule
// keeps an address valid.
const BASE_TEXT = "filled";

// The longest string and the most array rows the plan writes into a spec.
// A sample is SOURCE TEXT, so a bound is also a file size: `minLength:
// 1e9` threw "Invalid string length" while the plan built a gigabyte
// literal, and a row minimum that large would never finish. The caps sit
// far above any bound a form field carries (a 65 535-character column
// still gets its probe); past them the field gets no sample and no probe,
// and its path is listed in unsampledPaths.
const SAMPLE_LENGTH_CAP = 100_000;
const SAMPLE_ROWS_CAP = 1_000;

// A length or row bound a sample can be counted out for: a non-negative
// integer within the cap. JSON Schema mode refuses the other shapes before
// they get here, but zod constructs `z.string().max(-2)` without complaint,
// and "x".repeat(-1) threw "Invalid count value: -1" out of the plan, so
// the plan checks for itself. Undefined reads as "no usable bound".
const countable = (bound: number | undefined, cap: number): number | undefined =>
  bound !== undefined && Number.isInteger(bound) && bound >= 0 && bound <= cap
    ? bound
    : undefined;

// Whether validValues fails this node's own length or row bound: a minimum
// that is present but not countable (the sample falls short of it), or a
// maximum that is negative or fractional (nothing built here fits it). A
// maximum past the cap is fine, the short sample is inside it.
const unsampled = (spec: FieldSpec): boolean => {
  if (spec.kind !== "string" && spec.kind !== "array") return false;
  if (spec.kind === "string" && spec.format !== undefined) return false;
  const { minLength, maxLength } = spec.checks ?? {};
  const cap = spec.kind === "string" ? SAMPLE_LENGTH_CAP : SAMPLE_ROWS_CAP;
  return (
    (minLength !== undefined && countable(minLength, cap) === undefined) ||
    (maxLength !== undefined &&
      countable(maxLength, Number.MAX_SAFE_INTEGER) === undefined)
  );
};

const stringSample = (spec: StringSpec): string => {
  if (spec.format !== undefined) return FORMAT_SAMPLES[spec.format].good;
  const min = countable(spec.checks?.minLength, SAMPLE_LENGTH_CAP) ?? 0;
  const max =
    countable(spec.checks?.maxLength, SAMPLE_LENGTH_CAP) ??
    Number.POSITIVE_INFINITY;
  const length = Math.min(Math.max(BASE_TEXT.length, min), max);
  return length <= BASE_TEXT.length
    ? BASE_TEXT.slice(0, length)
    : BASE_TEXT + "x".repeat(length - BASE_TEXT.length);
};

// The number sample: 1 when unbounded, else the smallest legal value at
// the lower edge, pulled back to the largest legal value at the upper
// edge when the two collide. "Legal" folds integrality in: an exclusive
// edge on an integer steps to the next whole number (`.int().gt(0.5)` is
// 1, not 1.5), and a non-integer walks one unit past an exclusive edge so
// the sample stays a readable literal.
//
// When BOTH edges exist and the unit-stepped candidates cross (the window
// is narrower than one unit: `.gt(0).lt(1)` gives lowest 1, highest 0),
// the old min(lowest, highest) picked the bound itself and the generated
// spec failed on its own "valid" sample. The midpoint is inside any
// non-empty window regardless of exclusivity; for an integer field whose
// window holds no whole number there is no legal sample at all, so the
// midpoint is emitted anyway and the round trip reports it.
const numberSample = (spec: NumberSpec): number => {
  const checks = spec.checks;
  if (checks === undefined) return 1;
  const int = checks.int === true;
  const lowest =
    checks.min === undefined
      ? 1
      : checks.minExclusive === true
        ? int
          ? Math.floor(checks.min) + 1
          : checks.min + 1
        : int
          ? Math.ceil(checks.min)
          : checks.min;
  const highest =
    checks.max === undefined
      ? Number.POSITIVE_INFINITY
      : checks.maxExclusive === true
        ? int
          ? Math.ceil(checks.max) - 1
          : checks.max - 1
        : int
          ? Math.floor(checks.max)
          : checks.max;
  const bothBounded = checks.min !== undefined && checks.max !== undefined;
  return bothBounded && lowest > highest
    ? ((checks.min ?? 0) + (checks.max ?? 0)) / 2
    : Math.min(lowest, highest);
};

// The rejecting sample for a bounded field, or null when the field carries
// no bound a sample can cross (a minLength of 0, say). Order: minimum,
// maximum, integrality, one probe per field keeps the spec readable.
const boundProbe = (
  spec: StringSpec | NumberSpec,
): Readonly<{ reason: string; bad: string }> | null => {
  if (spec.kind === "string") {
    if (spec.format !== undefined || spec.checks === undefined) return null;
    // Only a countable bound is probed (see countable): the probe writes a
    // string one character past the edge, so the edge itself must be a
    // length the plan can write. The maximum leaves room for that one
    // extra character under the cap.
    const minLength = countable(spec.checks.minLength, SAMPLE_LENGTH_CAP);
    const maxLength = countable(spec.checks.maxLength, SAMPLE_LENGTH_CAP - 1);
    return minLength !== undefined && minLength > 0
      ? {
          reason: `shorter than ${minLength} character${minLength === 1 ? "" : "s"}`,
          bad: q("x".repeat(minLength - 1)),
        }
      : maxLength !== undefined
        ? {
            reason: `longer than ${maxLength} character${maxLength === 1 ? "" : "s"}`,
            bad: q("x".repeat(maxLength + 1)),
          }
        : null;
  }
  const checks = spec.checks;
  if (checks === undefined) return null;
  return checks.min !== undefined
    ? checks.minExclusive === true
      ? { reason: `at or below ${checks.min}`, bad: String(checks.min) }
      : { reason: `below ${checks.min}`, bad: String(checks.min - 1) }
    : checks.max !== undefined
      ? checks.maxExclusive === true
        ? { reason: `at or above ${checks.max}`, bad: String(checks.max) }
        : { reason: `above ${checks.max}`, bad: String(checks.max + 1) }
      : checks.int === true
        ? { reason: "that is not an integer", bad: "1.5" }
        : null;
};

// Does a blank form fail at this scalar? (See the header: strings pass ""
// unless formatted or length-bounded, booleans pass false, defaults fill
// themselves.)
const blankInvalid = (spec: FieldSpec): boolean => {
  if (spec.optional || spec.nullable || spec.defaultValue !== undefined) {
    return false;
  }
  switch (spec.kind) {
    case "number":
    case "date":
    case "enum":
      return true;
    case "string":
      return spec.format !== undefined || (spec.checks?.minLength ?? 0) > 0;
    default:
      // Containers are walked, not judged here; booleans pass false.
      return false;
  }
};

// An array seeds [] whatever its wrappers say (emitInitialValues never
// materializes rows, and a captured default array is not seeded), so a
// minimum row count fails the blank form even on an optional array: []
// is defined, and zod checks it.
const blankArrayInvalid = (spec: FieldSpec): boolean =>
  spec.kind === "array" && (spec.checks?.minLength ?? 0) > 0;

// A VALID literal for one spec, the inverse of emitInitialValues' blank.
const validLiteral = (spec: FieldSpec, level: number): string => {
  const ind = "  ".repeat(level);
  const child = "  ".repeat(level + 1);
  switch (spec.kind) {
    case "string":
      return q(stringSample(spec));
    case "number":
      return String(numberSample(spec));
    case "boolean":
      return "true";
    case "date":
      return `new Date("2026-01-02T00:00:00.000Z")`;
    // Quoted like every other literal: an option carrying a quote or a
    // backslash (z.enum(['say "hi"'])) interpolated raw broke the spec.
    // codegen's q rather than a bare JSON.stringify, which leaves U+2028
    // and U+2029 raw (see q).
    case "enum":
      return q(spec.options[0] ?? "");
    case "object":
      return spec.fields.length === 0
        ? "{}"
        : [
            "{",
            ...spec.fields.map(
              (field) =>
                `${child}${propKey(field.name)}: ${validLiteral(field.spec, level + 1)},`,
            ),
            `${ind}}`,
          ].join("\n");
    case "array": {
      // Empty is the safe valid guess unless a minimum demands rows; the
      // rows are the item's own valid literal, so a bounded row satisfies
      // its own bounds too. A minimum the plan cannot count out (see
      // countable) writes no rows; unsampledPaths names the array.
      const rows = countable(spec.checks?.minLength, SAMPLE_ROWS_CAP) ?? 0;
      return rows === 0
        ? "[]"
        : `[${Array.from({ length: rows }, () => validLiteral(spec.item, level)).join(", ")}]`;
    }
    case "tuple":
      return `[${spec.elements.map((element) => validLiteral(element, level)).join(", ")}]`;
    case "union": {
      const first = spec.variants[0];
      if (first === undefined) return "{}";
      return [
        "{",
        `${child}${propKey(spec.discriminant)}: ${q(first.tag)},`,
        ...first.fields.map(
          (field) =>
            `${child}${propKey(field.name)}: ${validLiteral(field.spec, level + 1)},`,
        ),
        `${ind}}`,
      ].join("\n");
    }
  }
};

export const emitValidValues = (ir: FieldSpec): string => validLiteral(ir, 0);

// Every node validLiteral wrote a sample for that fails its own length or
// row bound (see unsampled), by path. The walk visits exactly what
// validLiteral visits: an array's item whether or not rows were written,
// and a union's FIRST variant, the one the literal materializes.
const unsampledPathsOf = (
  spec: FieldSpec,
  segments: readonly string[],
): readonly string[] => [
  ...(unsampled(spec)
    ? [segments.length === 0 ? "(root)" : segments.join(".")]
    : []),
  ...((): readonly string[] => {
    // A subset on purpose: only the container kinds have children to
    // visit, every scalar kind is a leaf judged above.
    switch (spec.kind) {
      case "object":
        return spec.fields.flatMap((field) =>
          unsampledPathsOf(field.spec, [...segments, field.name]),
        );
      case "array":
        return unsampledPathsOf(spec.item, [...segments, "*"]);
      case "tuple":
        return spec.elements.flatMap((element, index) =>
          unsampledPathsOf(element, [...segments, String(index)]),
        );
      case "union":
        return (spec.variants[0]?.fields ?? []).flatMap((field) =>
          unsampledPathsOf(field.spec, [...segments, field.name]),
        );
      default:
        return [];
    }
  })(),
];

type WalkAcc = Readonly<{
  required: readonly RequiredCase[];
  arrayMin: readonly RequiredCase[];
  formats: readonly FormatCase[];
  bounds: readonly BoundCase[];
  fills: readonly LabelFill[];
  // EVERY label a blank render shows a labeled control under (scalar
  // leaves, degraded placeholders, a union's discriminant and its first
  // variant's leaves), whatever its validity. getByLabelText throws on a
  // repeated label, so uniqueness must be judged against all of them, not
  // against the blank-invalid subset: a required "Age" beside an optional
  // "Age" in another section was picked before, and the spec threw.
  labels: readonly string[];
}>;

const EMPTY: WalkAcc = {
  required: [],
  arrayMin: [],
  formats: [],
  bounds: [],
  fills: [],
  labels: [],
};

const merge = (a: WalkAcc, b: WalkAcc): WalkAcc => ({
  required: [...a.required, ...b.required],
  arrayMin: [...a.arrayMin, ...b.arrayMin],
  formats: [...a.formats, ...b.formats],
  bounds: [...a.bounds, ...b.bounds],
  fills: [...a.fills, ...b.fills],
  labels: [...a.labels, ...b.labels],
});

const labelCounts = (labels: readonly string[]): ReadonlyMap<string, number> =>
  labels.reduce<ReadonlyMap<string, number>>(
    (map, label) => new Map([...map, [label, (map.get(label) ?? 0) + 1]]),
    new Map(),
  );

const walkFields = (
  fields: readonly NamedField[],
  prefix: readonly string[],
  // The run's typed-path budget in segments (--path-depth, default 9).
  budget: number,
): WalkAcc =>
  fields.reduce((acc, field) => {
    // A dotted key has no binding at all (the emitters skip it), so it shows
    // no control; a degraded leaf renders its placeholder under the label
    // and counts for uniqueness but takes part in no case.
    if (field.name.includes(".")) return acc;
    const segments = [...prefix, field.name];
    // A field past the path-depth budget is a depth TODO in the component:
    // nothing binds there and no control renders. The header always said
    // such fields are skipped, but the walk never knew the budget, so a
    // 10-segment leaf still got a probe (fillAndBlurField at a path outside
    // the typed union, a type error in the spec) and a label query for a
    // control that is not on screen. Same predicate the emitters decide
    // with, so the plan and the component draw one boundary; a container
    // over the budget takes its whole subtree with it.
    if (overDepthBudget(field.spec, segments.length, budget)) return acc;
    if (field.spec.todo !== undefined) {
      return merge(acc, { ...EMPTY, labels: [field.label] });
    }
    const path = segments.join(".");
    // The discriminant select carries the union's label; the first variant
    // is the one the blank form materializes, so its leaves are on screen.
    if (field.spec.kind === "union") {
      const first = field.spec.variants[0];
      return merge(acc, {
        ...EMPTY,
        labels: [field.label, ...(first?.fields ?? []).map((f) => f.label)],
      });
    }
    if (field.spec.kind === "object") {
      const inner = walkFields(field.spec.fields, segments, budget);
      // An optional/nullable object starts undefined/null (emitInitialValues),
      // so a blank submit never reaches its members: zod does not check the
      // children of an absent parent. Listing them as blank-invalid would
      // assert errors that cannot appear. Bound, format, and fill cases
      // stay: a fill materializes the parent, and the probe then validates.
      return merge(
        acc,
        field.spec.optional || field.spec.nullable
          ? { ...inner, required: [], arrayMin: [] }
          : inner,
      );
    }
    // The array itself is judged (its row minimum), its rows are not: the
    // blank form holds none.
    if (blankArrayInvalid(field.spec)) {
      return merge(acc, { ...EMPTY, arrayMin: [{ path, label: field.label }] });
    }
    if (!isScalarSpec(field.spec)) return acc;
    const required: readonly RequiredCase[] = blankInvalid(field.spec)
      ? [{ path, label: field.label }]
      : [];
    const probe =
      field.spec.kind === "string" || field.spec.kind === "number"
        ? boundProbe(field.spec)
        : null;
    // The field's sample is built from the bounds and formats the IR
    // carries, blind to any check it does not (a regex, a multipleOf, a
    // refine). The round trip already skips over such a field, but the
    // probes kept their accepting half: for z.string().min(3).regex(/^ABC/)
    // the bound probe filled "filled" and asserted no error, and the
    // generated test failed on its own schema. The rejecting half is still
    // true (a two-character value is refused whatever the regex says), so
    // it stays; only the claim that the sample passes is dropped.
    const sampleTrusted =
      field.spec.unmodeledChecks === undefined && !unsampled(field.spec);
    const bounds: readonly BoundCase[] =
      probe === null
        ? []
        : [
            {
              path,
              label: field.label,
              ...probe,
              ...(sampleTrusted ? { good: validLiteral(field.spec, 0) } : {}),
            },
          ];
    const formats: readonly FormatCase[] =
      field.spec.kind === "string" && field.spec.format !== undefined
        ? [
            {
              path,
              label: field.label,
              format: field.spec.format,
              bad: FORMAT_SAMPLES[field.spec.format].bad,
              ...(sampleTrusted
                ? { good: FORMAT_SAMPLES[field.spec.format].good }
                : {}),
            },
          ]
        : [];
    // Label fills drive DOM change events, so only text-shaped controls
    // qualify (numbers type as text into the kit-agnostic inputs; enums
    // render selects and dates render pickers, store-level cases cover
    // those). A fill is asserted NOT to flag its control, the same claim
    // as a probe's accepting half, so an untrusted sample is not typed in.
    const fills: readonly LabelFill[] = !sampleTrusted
      ? []
      : field.spec.kind === "string"
        ? [{ label: field.label, text: stringSample(field.spec) }]
        : field.spec.kind === "number"
          ? [{ label: field.label, text: String(numberSample(field.spec)) }]
          : [];
    return merge(acc, {
      ...EMPTY,
      required,
      formats,
      bounds,
      fills,
      labels: [field.label],
    });
  }, EMPTY);

export const collectTestPlan = (
  ir: FieldSpec,
  // The run's typed-path budget (--path-depth): the caller passes the same
  // number it hands the emitters, so a field the component degrades to a
  // depth TODO is a field the spec does not address.
  pathDepth: number = FORMSTAND_PATH_DEPTH,
): GeneratedTestPlan => {
  const walked =
    ir.kind === "object" ? walkFields(ir.fields, [], pathDepth) : EMPTY;
  // The render/browser layers query by label, so a fill and the blank-submit
  // control must each be unambiguous among EVERY rendered label (see
  // WalkAcc.labels), not only among the fills or the blank-invalid set.
  const counts = labelCounts(walked.labels);
  const unique = (label: string): boolean => counts.get(label) === 1;
  const fills = walked.fills.filter((fill) => unique(fill.label));
  const firstInvalid = walked.required.find((entry) => unique(entry.label));
  return {
    requiredPaths: walked.required,
    arrayMinPaths: walked.arrayMin,
    formatChecks: walked.formats,
    boundChecks: walked.bounds,
    renderFormatCheck: walked.formats.find((check) => unique(check.label)),
    validValues: emitValidValues(ir),
    unsampledPaths: unsampledPathsOf(ir, []),
    labelFills: fills,
    firstInvalidLabel: firstInvalid?.label,
  };
};
