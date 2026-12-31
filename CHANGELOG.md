# Changelog

## 0.27.0 — 2026-12-31

### Added

- `formstand/core`: `createForm`, validation, paths and `persistForm` without
  React, for an API server, a worker or a script that validates with the same
  schema. The main entry needs React installed to load at all.
- `form.setUnreadable(path, { text, message? } | null)`, `field.unreadable`
  and `field.setUnreadable`: how an input that parses text itself tells the
  form it is showing something it could not read. `NumberField`,
  `useNumberInput` and `useMaskedInput` call it for you.
- `invalidMessage` on `NumberField` and `useNumberInput`, and `message` on
  `useMaskedInput`'s `{ kind: "invalid" }`.

### Fixed

- `NumberField`, `useNumberInput` and `useMaskedInput`: text that does not
  read as a value (`24O0` with a letter O, a phone number one digit short)
  let Enter submit the last good value from behind it, or a missing one, and
  blur wiped it without an error. It now stays on screen, makes the field
  invalid in every validation pass, and blocks submit until it is corrected,
  cleared or reset. The error uses the field schema's own words.
- formstand no longer imports zod at run time, only its types. An app that
  writes `import * as z from "zod"` and bundles with esbuild used to ship all
  of zod, every locale included, because the library asked for it: a small
  form went from 105.8 kB to 38.9 kB gzipped. `import { z } from "zod"` is
  unchanged under esbuild, which keeps that object whole.
- Validating one field of an optional section no longer runs its siblings'
  async rules. A section wrapped in `.optional()`, `.nullable()`,
  `.default()`, `.prefault()` or `.readonly()` sent every field in it to the
  full-form parse; without checks of its own it is now read like a bare
  `z.object`.
- An async verdict on one field is no longer lost when the user types into
  another field while the check runs, on a form with a root `.refine()` (or
  any wrapper that makes a field pass parse the whole form). The stale
  result was dropped and nothing ran the check again, so a "username taken"
  never showed until submit. `validateFieldAsync` and
  `validateFieldsAsync` now run again on the live values, one run at a
  time, and resolve to that verdict. A field that itself changed in flight
  is still left to its own trigger. An async refine can be called more often
  than before in this one case.

## formstand-cli 0.26.2 — 2026-12-31

### Fixed

- The generated mui, chakra, mantine and antd number fields carried a copy
  of the number input rule that let Enter submit the last good value from
  behind text like `24O0`. They now call the library's `useNumberInput`, so
  regenerate to pick this up, with formstand 0.27.0 or newer for the fix
  itself. Later fixes to the rule arrive with a library upgrade.

## formstand-cli 0.26.1 — 2026-12-18

### Fixed

Found by the same outside edge-case review as formstand 0.26.6. Each was
reproduced before it was changed, and each has a test that fails without
its fix. Output for a schema that generated and compiled before is
unchanged, apart from the cases under "Changed output" below.

Generated code that did not compile:

- A schema whose only text field is a textarea (`fields[path].as:
  "textarea"`) emitted its control without the imports it uses, in every
  kit, and the module layout skipped the adapter file.
- A table with a degraded column (a `z.record`, say) cast its cell binding
  to `UseFieldReturn` without importing the type in the plain kit.
- Keys that are not an ASCII word: a key with no ASCII letter (`名前`,
  `!!!`, an emoji) produced names such as `const Array` or `const 2Row`
  and an empty label. Casing now keeps the letters of every script, and a
  key with no letter or digit at all is named `Unnamed` and labelled with
  the key itself.
- A row or variant field named `undefined`, `arguments` or `eval` was
  declared under that name. It now takes a trailing underscore, as a
  reserved word does.
- A schema exported as `form` (or another name the component declares)
  collided with the component's own const. It is imported under an alias.
- A union keyed like a component local, two unions whose keys case to one
  stem, and a variant field named `valid`, `dirty` or `heading` in the
  module layout each declared a name twice.
- A `.default()` on a `z.enum` backed by a TypeScript enum was seeded as the
  member's value under a checked annotation (TS2322). The draft takes the
  cast instead.
- A union whose variants hold only objects or tuples called
  `useVariantField` without importing it, and the module layout's
  `hooks.ts` did not export it.
- A schema whose only array sits inside a union variant used the kit's
  heading, error text and buttons without importing them, in all five kits.
- One field name with a different kind of value from variant to variant
  (`value: string` in one, `value: number` in another) bound one hook typed
  as both and spread it into a text control. Each kind now gets its own
  binding and its own control.
- Module layout: `hooks.ts` left out the tuple hook when the tuple sat
  inside an object section; an array of nullable or optional object rows
  indexed a nested field out of `T | null`; and with a narrowed
  `--path-depth`, array sections and root tuples and unions bound paths
  past the budget instead of leaving the depth TODO.
- Single file: a variant array whose rows sit exactly at the path-depth
  budget called `useVariantField` without importing it.

Schemas read wrongly:

- zod: `.nonoptional().optional()` and `.nonoptional().default(x)` came out
  required. `z.literal([])`, `z.union([])` and
  `z.discriminatedUnion(key, [])` became a select with no option; each is a
  TODO now.
- Types: a built-in class (`RegExp`, `Set`, `Uint8Array`, `File`) was
  expanded into its members as form fields, and `[Symbol.iterator]`
  members became schema keys. A tuple with a rest element
  (`[string, ...number[]]`) lost the rest without a word. A discriminated
  union that contains itself ran to the depth limit (a 687 kB schema for a
  two-branch type); it is a "recursive type" TODO at the first repeat.
- JSON Schema: `nullable: true` beside `oneOf` or `anyOf` was dropped; an
  empty `oneOf` or `anyOf` became `z.enum([])`; `allOf` around a `$ref` to
  an untyped enum became `z.object({})`; a `$ref` array index such as
  `01`, `1e0` or an empty segment resolved to an item; a negative or
  fractional `minLength`, `maxLength`, `minItems` or `maxItems` was emitted
  as written.

Generated tests (`--tests`):

- Text from the schema could leave its comment and run as code in the
  generated spec: a JSON Schema `format` holding a line break, or a
  property name holding U+2028 or U+2029. Every comment line and every
  string literal in a spec is now escaped against all four line
  terminators.
- A field past `--path-depth` (a depth TODO in the component) still got
  test cases, which did not typecheck.
- Two fields with the same label (`shipping.email`, `billing.email`) made
  the render case's label query throw. The case runs on a field whose
  label is unique, or not at all.
- A field with a check the generator does not model (a regex beside a
  length bound, the far side of a `.pipe()`) was asserted to accept the
  sample value. The rejecting half of the case stays; the accepting half
  is a comment.
- A field named `toString`, `constructor` or `valueOf` read the inherited
  member off the error map, so its assertions could not fail or could not
  pass. Assertions read the map's own keys.
- A negative length bound (`z.string().max(-2)`) or a huge one
  (`minLength: 1e9`) crashed the run without naming a field.

Command line:

- `--columns toString`, a config file saying the same, and an input file
  named `toString` or `constructor` were read through inherited members.
- `--watch` exited on the first save that did not parse. It reports the
  error and keeps watching.
- `--wizard --json` started the interactive wizard under a caller that
  asked for JSON. It is refused, as a JSON document.
- The wizard accepted a lowercase component name, asked every remaining
  question, and then failed on the command it had composed. It asks again.

### Changed output

For schemas that compiled before:

- An optional or nullable tuple starts `undefined` or `null`, like an
  optional object, where it used to start filled with blanks that failed
  validation on a field the schema calls optional. The first write to a
  position creates the array.
- Single file: a dotted key shared by every variant of a union was bound as
  a path (`pay.a.b` walks `pay`, `a`, `b`). It gets the dotted-key TODO the
  module layout already emitted.
- Labels and identifiers for keys with non-ASCII letters keep those
  letters.
- The round trip in a generated spec is skipped, with the path named, for
  a field behind a `.pipe()` whose far side validates.

### Known limit

- A TypeScript enum whose member names equal their values
  (`enum Status { Active = "Active" }`) is the same object at run time as
  `z.enum(["Active"])`, so the generator cannot tell them apart and the
  plain single-file output does not compile for it. The reference page has
  the workaround.

## 0.26.6 — 2026-12-18

### Fixed

Found by an outside edge-case review. Each was reproduced before it was
changed, and each has a test that fails without its fix.

- 0.26.5 regression: clearing a field over
  `z.preprocess(fn, z.string().optional()).nullable()` wrote `undefined`,
  which goes to `fn` first, where 0.26.4 wrote the `null` the outer
  `.nullable()` takes without running it. `emptyValueForSchema` reads
  through a preprocess only while no wrapper in front of it has answered.
- `setAtPath`, and so `setValue` and the array ops: a write refused below a
  container that did not exist yet (an index over the cap, a string key
  into what the schema says is an array) still created the missing objects
  on the way down, holding `undefined`, right after warning "value left
  unchanged". Nothing is written now, and the values keep their identity.
- `setAtPath("__proto__.0", ...)` on an object with no such key of its own
  wrote into a copy of `Object.prototype` where an array belonged.
- `valuesEqual(new Array(3), [1, 2, 3])` was `true`, and `false` the other
  way round. Every slot is compared now; a hole reads as `undefined`.
- `isClearableSchema` asked whether each side of a `.pipe()` takes some
  blank, not the one `emptyValueForSchema` states, so
  `.nullable().pipe(z.string().optional())` was clearable to a `null` its
  far side refuses. zod's types refuse such a pipe, so this reaches
  JavaScript and casts only.
- An object schema with digit keys (`z.object({ "2025": ... })`): the field
  had no `emptyValue` or `clearable`, and a write below such a key created
  an array where the schema states a record.
- `dirtyFields()` and `diff()` reported a value under `"__proto__"` at the
  root instead of at its key.
- `persistForm` threw away a draft holding a `constructor` or `toString`
  key that the initial values leave out, as a shape conflict.
- `reset()` while a submit is still running: `isSubmitting` went `false`
  although the next `submit()` was still skipped until the running one
  settled, and a `setSubmitting(true)` from before the reset came back
  afterwards and stayed. `isSubmitting` now stays `true` until the running
  submit settles, then reads `false`.
- An array op (`arrayPush`, `arrayRemove` and the rest) while a row's async
  rule was in flight: the row's `isValidating` flag dropped at once, but
  the pass still committed its error later, and after a remove it landed
  on the row that had moved into that index. The op now drops those passes.
- `resetField(path)` while that field's async rule was in flight: the pass
  wrote its error back right after the reset cleared it, when the field
  was already at its initial value or had no initial slot.
- An array op on an array held inside a class instance, which the form
  will not rebuild, still moved the rows' errors and touched marks.
- `useField` with `debounceMs`: a validation waiting on its timer survived
  `adoptValues(form.getState().values)` (the save-then-rebase recipe) and a
  `reset()` followed by an edit to another field, and put its error on the
  rebased form.
- `useFormSteps`: after `back()` during a forward `goTo()`, the walk went on
  to validate the steps ahead, writing their errors and touched marks. And
  going back and forward again to the step an older `goTo()` started from
  let that older call carry the wizard on to its target.
- `DateField` and `dateInputProps`: picking a day over a date that is
  already held stored a year under 100 as 19xx (`0050-06-15` became 1950).
- `useFieldArray` on an array at the root of the form (reached through the
  path-selector overload or a schema-less form): `update()` was dropped,
  and a nested array's row ids did not follow their row through a move.
- `useVariantField` and `useVariantFieldArray` with `""` as the union path
  (schema-less and widened forms; the typed overloads do not offer it)
  read `undefined` and wrote under a `""` key.
- `useFieldArray`'s `remove`, `insert`, `move` and `swap` revalidated after
  an op the form skipped for an index out of range, so a click that did
  nothing put up the array's own error.
- `focusFirstError` and `focusField`: a named control hidden with the
  `hidden` attribute (or inside a `hidden` or `inert` ancestor) claimed its
  path, could not be focused, and kept the visible `id={path}` control
  from being tried. An `id` on an element with no `focus()` no longer
  throws.
- `FormstandDevtools`: an invalid `Date` in the values threw and took the
  surrounding tree down; the panel kept showing "dirty" after
  `adoptValues(form.getState().values)`; typed arrays and class instances
  were listed key by key; a value that holds itself overflowed the stack.
- `formstand/testing`: `fillAndBlurField` left an unhandled rejection when
  both gates validated (`mode: "all"`) and an async rule threw. `fillFields`
  returned nothing, so a fixture over an async rule had no pass to await;
  it now returns each entry's result.

### Docs

- `usePersistForm`: the API page said the options are read again when
  `options.storage` changes. They are not: storage is read through on every
  call, so a swap moves the same draft to another backend without
  reloading it. The page now says so, and says to give another user's
  draft another `key`.

## 0.26.5 — 2026-12-18

### Fixed

- Clearing a number input over `z.preprocess(fn, z.number().nullable())`
  writes `null`, the blank the schema behind the preprocess states. It
  used to get `undefined`, the fallback for a required field, which a
  nullable schema refuses unless `fn` turns it into something else.
  `emptyValueForSchema` and `useField`'s `emptyValue` now read
  through a preprocess. `isClearableSchema` does not, as before: a text
  input over a preprocess keeps its `""`, which is what such a function
  is usually written for.

### Docs

- `reset(nextInitial)` merges over the starting values, so a key left
  out keeps the value it had. The pages that suggest `form.reset(values)`
  for data that arrives later now say to give every key when the form is
  to hold a different record, or to use `adoptValues`.

## 0.26.4 — 2026-12-16

### Fixed

- Clearing a control over a nullable or optional field that has a
  `.transform()`, `.pipe()`, `.readonly()` or `.catch()` after it writes
  the blank the schema takes. `z.number().nullable().transform(...)` used
  to get `undefined`, which the schema refuses, and the string version was
  left at `""`. `emptyValueForSchema`, `isClearableSchema` and
  `useField`'s `emptyValue` and `clearable` now read the schema's input
  side. A field whose pipe refuses the blank further along
  (`z.string().nullable().pipe(z.string().min(1, "Required"))`) is not
  clearable, so it keeps its `""` and the author's message. A
  `z.preprocess` is not looked behind.
- Restoring a persisted draft no longer brings back the initial value of an
  `.optional().transform()` field the user had cleared.

## 0.26.3 — 2026-11-19

### Fixed

- `parseNumberText` (and so `NumberField` and `numberInputProps`) read a
  long digit run that fails at its end in quadratic time; the decimal
  pattern no longer lets a dotless run split between two digit groups.
  It accepts exactly the strings it did before.

## 0.26.2 — 2026-11-13

### Fixed

- `useField` (and every bound component) under an inline
  `z.lazy(() => z.object(...))` threw "Maximum update depth exceeded" at
  mount in 0.26.1: the introspection walk called the lazy getter, which
  builds a fresh schema per call, so the field's schema node changed on
  every selector run. The walk reads zod's cached inner type instead.
- The persisted-draft gap fill no longer restores keys the draft dropped
  under a `z.any()`, `z.unknown()` or `z.custom()` slot; a free-form slot
  declares no keys to restore.
- `dateToInputText` renders a whitespace-padded date-only string
  (`" 2026-02-28 "`) as that day instead of `""`.

## 0.26.1 — 2026-11-13

### Added

- `watchField` listeners receive the previous snapshot as a second
  argument, `listener(snapshot, prev)`, the way `watchValue` passes the
  previous value.
- `useFieldArray` returns `validateAsync()`, the awaitable twin of
  `validate()`; `FieldArrayFormApi` gains the optional
  `validateFieldAsync` member that backs it.
- `useVariantField` and `useFields` (and their bound forms from
  `createFormHooks`) take the same `options` as `useField`, so a variant
  or composite field can debounce its change validation.
- `FormActionOptions.force`, mirroring `SubmitOptions.force`.

### Fixed

- `validateOnMount` judges every baseline the form takes: the pass runs
  again after `reset()` (unless `keepErrors`) and after `adoptValues()`,
  so a persisted draft adopted over the initial values no longer opens a
  `useIsValid` gate for an invalid draft.
- `validateFieldsAsync` pruned live errors with a stale full-form map
  when a batch mixed a full-parse path with an index into an empty array
  and the values changed in flight; the prune now rides only while the
  whole values reference held.
- `restore()` disowns in-flight async passes the way `reset()` and
  `adoptValues()` do, so a pass started before the restore cannot commit
  a verdict onto the restored state.
- `persistForm`'s gap fill fills a nullable-but-required key the draft
  lacks, no longer splices one union variant's key into another, and no
  longer resurrects a `z.record` key the draft removed.
- A manual `load()` no longer writes the draft it just read straight
  back to storage.
- The auto-apply skips a draft the form already holds, so
  `usePersistForm` with an inline `storage` object (a resubscribe per
  render) no longer re-adopts the draft every render, wiping errors and
  dirty state and looping with `useFormValues`; StrictMode's second
  mount adopts nothing either.
- `useFieldArray`'s change and blur triggers report a throwing async
  array refine through `console.error`, the way `useField`'s triggers
  do, instead of leaving an unhandled rejection.
- `useFieldArray.update(index, item)` past the end (or with a
  non-integer index) is refused with a warning, like the index ops; it
  used to write `null` holes.
- `useFormSteps.next()` and `goTo()` judge a step on its live values: a
  step value that changed while an async rule was in flight is validated
  again instead of advancing on the stale verdict. With no steps defined
  `next()` no longer sets the index to -1.
- `dateToInputText` reads a date-only string (a persisted draft's
  `"2026-03-01"`) as the calendar date it spells; the Date constructor
  parsed it as UTC midnight, which rendered the previous day west of UTC.
- The typed variant hooks bind a union nested inside another union's
  variant (`useVariantField(form, "shape.detail", "x")`); `UnionValueAt`
  walked common keys only, so neither spelling compiled.
- `CheckboxField` without a `label` no longer renders an empty `<label>`
  around the input.
- The devtools panel keeps its held snapshot across a collapse (0.26.0
  moved the held state into the open branch), and its diff shows a
  field cleared to `undefined` as `"undefined"` instead of `{}`.
- `fillAndBlurField` returns the fill's result when the blur gate did
  not validate (`mode: "onChange"`, or after a submit), instead of
  `undefined` for a pass it had started.
- `persistForm`'s gap fill walks through lazy, intersection and
  preprocess schemas again (the container check above stopped at them),
  so a plain required key under those roots is filled as in 0.26.0.
- `useField`'s `emptyValue` and `clearable` for a key shared by union
  variants follow the variant the live discriminant selects, so clearing
  a nullable field on the active variant writes `null` instead of the
  first variant's `undefined`.
- A write the path walker refuses (a string key into an array, a key
  through a `Date`) no longer rebuilds the values spine, so watchers do
  not fire, the op log is kept and spine server verdicts stay, matching
  the "value left unchanged" warning.
- A field-scoped pass that ran the full parse takes the parse's current
  message for an out-of-scope key it already held, so a cross-field rule
  with a dynamic message no longer shows the stale text.
- `usePersistForm` forwards every storage call to the storage of the
  latest render through a proxy instead of resubscribing when the
  `storage` identity changes: an inline storage object resubscribed on
  every render, and each outgoing subscription flushed, which collapsed
  the debounce to nothing and re-read the draft each render.
- `useFormSteps` reads the step the user is on when `next()`, `back()`
  or `goTo()` is called, not the step of the render the closure came
  from, so two awaited `next()` calls from one handler advance twice and
  a `back()` pressed during an in-flight advance wins at once. The three
  are reference-stable across renders now.
- `dateToInputText` renders `""` for a date-shaped string that spells no
  real day (`"2026-02-31"`) instead of the Date constructor's reading.
- The devtools panel renders `NaN` and the infinities as their own
  spelling in the fields table and the diff instead of `null`, and
  forgets its held snapshot when the `form` prop changes to another
  form instead of restoring the old form's state into the new one.

## 0.26.0 — 2026-11-12

### Added

- `PersistHandle.flush()` writes the pending debounced draft now, for
  the moments that cannot wait out the debounce (a route change, a
  `pagehide` handler). `dispose()` flushes too; see Fixed below.
- `submit` and `handleSubmit` take an options object in the second
  position: `submit(onValid, { onInvalid, onError, force })`, the shape
  `useFormAction`'s `FormActionOptions` always had, so `submit(onValid,
  undefined, { force: true })` is no longer the only spelling.
  `SubmitOptions` gains `onInvalid`; a positional `onInvalid` wins when
  both are given. The positional shape stays.
- `ErrorPath<TValues, D>` is exported: the path type `setError`,
  `clearErrors`, `validateField` and `validateFieldAsync` take
  (`FieldPath` plus the root `""`), for wrappers that forward those
  calls.
- `createFormHooks` binds the three hooks it skipped while the docs
  promised every hook: `use{Name}Action` and `use{Name}ActionState`
  (the form-actions bridges) and `use{Name}Persist` (`usePersistForm`),
  with the `BoundUseAction`, `BoundUseActionState` and `BoundUsePersist`
  types exported.
- `FieldSnapshot` (from `getFieldState` and `watchField`) carries
  `initialValue` and `firstError`, matching `useField`.
- `fillField`, `blurField` and `fillAndBlurField` from `formstand/testing`
  return the `FieldValidationResult` when the gate validated
  (`undefined` when it did not), so a test can await a pending async
  refine instead of guessing a delay.

### Fixed

- A throwing async refinement (a rejected fetch inside `refine(async
  ...)`) left `isValidatingForm` or `isValidating[path]` at `true` for
  good: none of the async passes released their flag when the parse
  rejected, so every spinner and submit gate built on them stuck after
  one network failure. The passes now release the flags they own before
  the rejection travels on to whoever awaited them. The passes nobody
  awaits, `validateOnMount` and the change and blur triggers inside
  `useField`, report the error through `console.error` instead of
  leaving an unhandled rejection.
- Switching a discriminated union's variant through its discriminant
  (`useField(form, "payment.method").setValue("paypal")`, which is how
  generated forms bind it) left the old variant's schema errors in place
  until a full `validate()` ran, so `useIsValid` read `false` for a form
  the schema accepted. A field-scoped pass that runs the full parse (any
  path under a union or a refined object) now also drops the schema
  errors elsewhere that the parse no longer reports. It still adds
  nothing outside its scope.
- `setErrors({ field: [] })`, an `updateState` patch of either error
  channel, and `restore()` kept empty lists as entries, where `setError`
  and `addErrors` dropped them, so one state read valid to `useIsValid`,
  errored to `useFormSteps`, and `[]` from `useField(...).error`. Every
  writer now drops an empty list.
- A throwing `onInvalid` resolved `{ kind: "error" }` without calling
  `onError`; it does now, like a throwing `onValid`.
- `persistForm`: unmounting inside the debounce window lost the last
  edits, because `dispose()` cancelled the pending write. It writes the
  draft first now.
- `persistForm`: `clear()` followed by `reset()` (the usual after-submit
  pair) wrote the fresh baseline straight back as a draft, which the
  next visit then adopted over whatever initial values the app had
  meanwhile computed. After `clear()`, a rebase that leaves the form
  pristine no longer writes; the next real edit does.
- `persistForm`: a draft stored before the schema gained a key erased
  that key's initial value from `values` and `initialValues`, so
  `reset()` could not bring it back and the user saw zod's generic
  message instead of yours. Required keys the draft lacks are now filled
  from the initial values (nested objects included); optional keys stay
  absent, since an optional the user cleared looks the same.
- `persistForm`'s shape guard refused legitimate drafts: `z.coerce.number()`
  behind a `""` initial value, and unions whose variants shape the same
  key differently. The guard now asks the schema whether a kind change
  is legitimate at the path before refusing, and a dev build logs why a
  draft that was present got ignored (version mismatch, shape conflict
  and its path, corrupt JSON), where `load()` used to return a silent
  `false`.
- `usePersistForm` ignored a change of `options.storage` and kept writing
  to the first storage it saw; it resubscribes on it, as it does for
  `key`.
- `DateField` and `dateInputProps` threw `value.getTime is not a
  function` at render after a persisted draft loaded a `Date` back as
  the string JSON made of it (persist does not revive Dates, by design),
  and the rewritten draft made the crash stick across visits. The input
  now shows the string's calendar date; the schema still rejects it at
  validation.
- `useFormSteps.goTo(NaN)` (a `Number("")` from an empty option)
  recursed without bound and froze the tab. A target that is not a
  finite number now resolves the current index.
- `parseNumberText`, behind `NumberField`, `numberInputProps` and
  `useNumberInput`, accepted every JavaScript number literal, so typing
  `0x10` stored 16. It reads plain decimal notation only.
- `useMaskedInput` cleared a required string field to `undefined` when
  its key was omitted from the initial values, because the initial
  value's type was the only signal. The current value counts too, so the
  field clears to `""` and reports your message instead of zod's.
- `useField`'s `debounceMs` also delayed the blur validation. Blur now
  drops a pending timer and validates at once.
- `useFields` returned a fresh object, `fields` array and `onBlur` on
  every render while its sibling hooks memoize; it keeps its identity
  until one of its fields changes. A paths tuple that changes length now
  throws the hook's own message, ahead of React's hooks-count error.
- `FormstandDevtools` labelled a server error as "(showing)" or "(behind
  a schema error)" by walking the flat schema-error map as a path, so a
  root verdict always read as behind and a nested key always as
  showing. It reads the key directly now.
- `FormstandDevtools` threw on a `bigint` value (`z.bigint()`), in the
  value preview and in the diff; a bigint renders as its literal
  spelling (`10n`).
- `FormstandDevtools` walked every leaf through `getFieldState` and ran
  `diff()` on every store write while collapsed; a collapsed panel now
  keeps only its store subscription.

## 0.25.0 — 2026-11-12

### Added

- `useVariantFieldArray(form, unionPath, field)`, the array twin of
  `useVariantField`: a `z.array` that lives in one variant of a
  discriminated union sits at a path `useFieldArray` cannot take, since
  `FieldPath` on a union offers only the keys every variant shares. The
  hook binds `${unionPath}.${field}` and types the rows from the variants
  that declare the array; `field` is a variant sub-path (`"lights"`,
  `"spec.lights"`, or a row template for an array nested in another
  variant array's rows), and a common-key array stays with plain
  `useFieldArray`, which the variant hook rejects. Same return as
  `useFieldArray`, row ids included. `createFormHooks` gains the bound
  `use{Name}VariantFieldArray`, and the type `VariantArrayFieldPath` is
  exported. formstand-cli emits it for arrays inside union variants.

### Fixed

- `createFormHooks(createForm(schema, options), name)` with the form
  created inline collapsed every depth-typed bound hook (`useXField`,
  `useXFieldArray`, `useXIsDirty`) to a `never` path: the inner call
  inferred its depth from the outer call's still-unresolved depth
  parameter, so the depth became the whole budget union. `createForm` and
  `useForm` now take their depth from `pathDepth` alone (`NoInfer` on the
  returned form), so the inline shape types like the const-form shape the
  docs show, and an explicit `pathDepth` still infers its literal.

## formstand-cli 0.26.0 — 2026-11-12

### Added

- An **array inside a union variant** generates instead of degrading to a
  TODO, in both layouts and every kit: a `{Stem}Rows` component on
  `useVariantFieldArray(form, unionPath, "lights")` (formstand 0.25), its
  row leaves on the variant path (the Bound components in the single-file
  layout, `useVariantField` on a row template in the module layout), the
  empty item typed from the hook, and deeper lists under those rows bound
  the same way. Under a union row item the row's own index renames to the
  next hole for the extracted component, as nested lists already do. Still
  a TODO: a union inside a variant, a union or tuple inside a variant
  array's rows, and an array every variant shares (a plain path, left to
  `useFieldArray`). Generated output with a variant array needs formstand
  0.25 or newer.

### Changed

- **Arrays of flat object rows generate as tables.** Where every row
  field is a scalar within the path budget and none carries a component
  override, the array renders as a table in both layouts and every kit:
  one column per row field with
  the label in the header (a description becomes the header's title), a
  `{Stem}Row` component per row binding each cell from hoisted `useField`
  hooks (`useVariantField` for an array inside a union variant) and
  naming the control through `aria-label`, a Remove column, and the
  array-level error plus the Add button under the table. antd's
  data-driven `Table` gets one cell component per column. Rows holding a
  container, scalar rows and rows with an overridden field keep the
  cards, and the new `fields: { "<path>": { layout: "cards" } }` opts a
  flat array back out; `layout: "table"` asserts one and errors, naming
  the row field, where it cannot be built.

### Fixed

- The single-file layout's TODO for a container that still degrades inside
  a row union's variant printed the hole-stripped naming path
  (`"pavements.sub"`), which names no field a reader can find. It prints
  the row template (`"pavements.${index}.sub"`), as the module layout
  already did.
- Two usage walks passed the wrong budget when descending into an
  array's rows, so anything two objects deep under a row was skipped: a
  discriminated union there rendered its variant controls without
  importing the prop builders they call, and a described leaf there was
  handed a `description` prop the Bound components did not declare.
  Both walks carry the real budget now.

## 0.24.0 — 2026-10-23

### Added

- `FormstandDevtools` takes `enabled`, an override for the build gate in
  either direction: `true` mounts the panel in a production build, for a
  page whose purpose is showing the form state; `false` hides it in
  development. Unset keeps the gate, which is what an app wants.

### Fixed

- The container rule for absent slots (0.23.0) stood on the introspection
  walk, which reads a union's key from the first member that declares it,
  so a `z.discriminatedUnion` whose variants declare the same key as an
  object and as an array made every write create the first variant's
  record, and the array variant then failed its own validation. The rule
  now has no opinion wherever a union sits on the path, and the segment
  type decides there, as the typed-paths guide already said.

### Internal

- The root `overrides` pin vite 6.4 and esbuild 0.25 under VitePress 1, in
  place of the esbuild-only pin. Vite 5 has no release for the three
  launch-editor advisories and VitePress 1 pins `^5.4`; its Vue plugin
  accepts vite 6, and the docs build, link check, painted pages and dev
  server all pass under it. Clears the root audit. Goes with VitePress 2.
- CI typechecks the core and the hooks with `lib: ["ES2022"]` and no DOM
  types (`npm run typecheck:nodom`), against a declaration of the only
  host globals they use; a DOM call reaching the core fails there.
- CI budgets the gzip size of the library's three entries and the
  playground's main chunk and stylesheet (`scripts/check-bundle-size.mjs`),
  a few percent above measured, so a bundle cannot regrow unnoticed.

### Docs

- "Public API and stability": which exports of `formstand`,
  `formstand/testing`, `formstand/devtools`, `formstand-cli` and
  `formstand-cli/codegen` are the contract (listed from the built
  declarations), what is internal and may move in a minor, the optional
  member rule of the structural form contracts, the stable parts of
  generated code, how semver is applied, and the deprecation policy. The
  roadmap's 1.0 criteria point at it.
- "Messages and localization": messages are strings the schema owns;
  per-check `error` text, zod's locales and `customError` for a whole app,
  stable keys translated at render, and the fact that the generator's
  emitted checks carry no messages. The errors guide links it.
- A Next.js example at `examples/next`: an app router page whose client
  form submits through `useFormActionState` to a `"use server"` action
  that re-parses the payload with the same zod schema before doing
  anything, with the rejection path shown end to end. CI builds it with
  `next build` against the published package; the suite renders the form
  and runs the action in-process against the source. The SSR guide's form
  actions section and the examples page link it.
- A starter template at `templates/vite-react`: Vite, React 19, zod,
  zustand, formstand's bound components on one schema, and formstand-cli
  as a dev dependency with an `npm run generate` script. Getting started
  and the README point at it with one `npx degit` line. CI installs and
  builds it against the published packages; the suite renders its form
  against the source.
- SSR guide: a "React Native and other DOM-free runtimes" section states
  the split the CI check enforces (core and hooks DOM-free; the bound
  components, prop builders, masked and number inputs, focus helpers and
  the devtools panel are DOM-only), shows a `TextInput` binding, and
  names the two caveats: `persistForm` wants a synchronous storage, and
  the statement is a typecheck plus a Node import, not a shipped Expo app.
- CLI: "Adding a UI kit", the contributor's checklist for a new `--ui`
  backend: the `UiTarget` parser and its refusal rules, the adapter
  helpers and `Backend` record in codegen.ts, the module layout's kit
  arms, the structural stub the typecheck tests map in, the playground
  tab and regeneration script, the matrix alias and probe, and the docs
  rows, with the antd backend named as the reference at each step. Linked
  from the UI kits page, the CLI index and the CLI README.
- The introduction states that formstand is zod only, by decision: the
  typed paths, the introspection, the field-scoped fast path and the
  generator read zod's own schema tree, so a Standard Schema adapter
  would keep validation and lose the rest. Getting started repeats it
  next to the peer ranges, and the roadmap records the decision and what
  would reopen it.
- Recipes: "Several async checks at once" shows the form-level
  `useIsValidating(form)` line, the submit gated on it, why `form.submit`
  cannot race a debounced check, and when to settle a batch with
  `validateFieldsAsync`; the validation guide's race section links it.
  The playground's Async demo gains a second async field with a different
  latency, the form-level line, and the gated submit.
- Playground: a Devtools tab mounts `formstand/devtools` next to a form
  built to fill every panel section (a root `refine`, an array rule, a
  server error button), so the panel can be tried without installing. The
  devtools guide links it and documents `enabled`.

## formstand-cli 0.25.0 — 2026-10-23

### Added

- `--json`: a machine-readable run. The same generation, then exactly one
  JSON document on stdout and nothing on stderr: `{ ok, files: [{ path,
  content, written }], notes, error? }`. Files are written under `--out`
  as before (`written: true`, path relative to the working directory) and
  only described without it (`written: false`, the path `--out` would
  have used); warnings become `notes`; a failed run keeps its exit code
  and carries the error text. Not with `--watch`; `--help` stays text.
- `--manifest`: the generator described as data (inputs, every flag and
  whether it takes a value, the kits with the MUI majors, layouts, section
  styles, columns, test runners, the `--json` document shape), derived
  from the parser's own constants. Runs alone. Together these are the
  agent-facing surface of formstand-cli; the MCP server that would wrap
  them belongs to generators-for-ai. One `--json` run per process at a
  time: a second run started while one is in flight (an in-process caller)
  refuses with its own document instead of pouring its files into the
  first; `--manifest --json` refuses as a document too.

## 0.23.0 — 2026-10-22

### Added

- `useFieldArray` parity with `useField`: the return carries the array
  path's own `touched`, `dirty` and `isValidating` flags, `setTouched`,
  `onBlur` (marks the array touched and validates it under the blur
  gate) and `validate` (array-scoped, the same `{ kind }` result), plus
  the whole-array writes `replace(items)`, `update(index, item)`,
  `prepend(item)` and `clear()`, revalidating under the change gate like
  the index ops. `replace` and `clear` go through `form.setValue`, so ids
  follow surviving row references (and a fresh row at the same index
  keeps that index's id); `update` writes one row in place and the row
  keeps its id. `FieldArrayFormApi` gains optional `setTouched` and
  `setValue` members for hand-rolled forms (absent members make the
  corresponding functions no-ops, like `setError`).
- `setAtPath` takes an optional container resolver, and `containerKindAt(
  schema)` builds one from a zod schema.

### Fixed

- A numeric-string key written into an absent optional `z.record` created
  an array (`setValue("lookup.0", "x")` on `lookup: undefined` yielded
  `lookup: ["x"]`, which the record schema then rejected). `createForm`
  now hands every value write the schema's answer for the slot being
  created, so a record stays a record and an array an array; only where
  the schema has no answer (a union, or the bare utility) does the
  segment type still decide. The field-schema introspection walk also
  descends into records, so a record child's `emptyValue` and `clearable`
  come from its value schema instead of the heuristic.
- A number-keyed record (`z.record(z.number(), z.string())`) offered no
  typed paths under it, so nothing inside could be bound. Its keys are
  now offered as `` `${number}` `` paths and `FieldValue` resolves them to
  the value type.

### Docs

- Roadmap: rewritten for the October state. The shipped "Now" items
  (StackBlitz links, brand collateral, generated tests) and the October
  review rounds move to the shipped history; a "Toward 1.0" section
  states the release criteria (a cycle with no `Changed` entries, a
  written public API list, error message ownership, a deprecation
  policy); Now holds the devtools playground tab, async coordination, a
  CI bundle size budget, the Standard Schema decision and the VitePress 2
  wait with the vite 5 alerts recorded; Later gains a starter template, a
  Next.js server-actions example, a React Native compatibility statement,
  the CLI as an agent tool surface and a UI kit adapter guide. The
  deprecation policy is written into "How releases happen".
- Playground: the Schema builder's component name, field and section
  names, and enum options describe their error lines through the shared
  `fieldA11y` helper, like the other hand-rolled demos; a section's
  "needs at least one field" line and the import dialog's parse error
  are announced, and the "fix the highlighted fields" line is a status
  region. The row ids are the field paths, so both row levels stay
  unique.

## 0.22.1 — 2026-10-22

### Fixed

- Nested `useFieldArray` row ids survive an outer reorder. Inner ids are
  stored per path (`teams.0.members`), so an outer `move`, `swap`, `remove`,
  `insert`, or whole-array write left the entry at `teams.2.members` meeting
  team A's members with team C's history: the same-index fallback handed the
  first rows the other team's ids, the rest reminted, and React remounted
  inputs a user may have been typing in. The outer hook now re-seats every
  descendant path's id entry to follow its row (by id, so an exact op
  mapping and a by-value reconciliation re-seat the same way), and drops the
  entries of a removed row's slot. Inner-only trees that reorder the outer
  array imperatively keep the value fallback.

### Docs

- Field arrays: the array-op revalidation sentence now matches the gate.
  Ops run under the change trigger, so in the default `onBlur` mode (and
  `onSubmit`) they stay silent until the first failed submit switches to
  `reValidateMode`; `onTouched` needs the array path itself touched;
  `onChange` and `all` revalidate at once. A "Render cost" note says the
  hook re-renders its caller on every keystroke in any row and how to
  keep rows cheap.
- Persistence: a loaded draft is adopted without validation, so a draft
  that fails the schema reads valid until something validates;
  `validateOnMount` runs before `persistForm` applies the draft and does
  not cover it, so call `form.validate()` after the load.
- `useFormValues` re-renders on every keystroke anywhere in the form; keep
  it out of per-row components.
- A `"use server"` action must parse `data` with the schema on the server
  on every path, not only the no-JS one.
- Masked inputs: `"empty"` writes `emptyValue` for clearable and non-string
  fields and `""` for a required string, as the 0.22.0 binding does.
- Components: the `SelectField` props row names the real option type, and
  the guide states the by-value `path` rule (`TextField` on a `z.number()`
  is a compile error) that the API page already had.
- CLI: the schema module and `formstand.config.ts` are executed through
  jiti, so point the CLI only at files you would run with `node`; the
  overview names all three inputs.
- Snippets import every name they use (`Form`, `FormStateApi`,
  `createForm`, `textInputProps`); the `onSubmit` snippet is in a tsx
  fence; `fillFields` is documented as typed per key.
- A "Security notes" section on validation.md collects server
  re-validation, untrusted drafts, and the CLI executing modules, with
  links to the sections that hold the detail.
- Roadmap: `--path-depth` moves to the shipped list. The remaining em
  dashes in the roadmap and the VitePress theme comments are reworded.
- Playground: every demo is a lazy chunk. The main bundle drops from
  2.95 MB (779 kB gzip) to 381 kB (116 kB gzip) and the main stylesheet
  from 601 kB to 34 kB; each tab's component, kit and stylesheet load on
  first visit, and the View code panel fetches source text on demand
  behind a static file tree. Mantine's sheet loads as its `@layer` variant
  so the shell's unlayered rules keep winning regardless of load order.
- Playground: the Conditional demo is a `z.discriminatedUnion` bound with
  `useField` for the discriminant and `useVariantField` for the branch
  fields, and the payload carries only the active branch (the flat version
  submitted the hidden card number alongside the bank fields).
- Playground: the hand-rolled demos wire each error line to its input
  (`aria-describedby`, `aria-invalid`, `aria-live`) through one shared
  helper and focus the first errored control after a failed submit; the
  View state / View code toggles expose `aria-pressed`; the MUI Invoice,
  shadcn Team and shadcn Onboarding contact rows label their
  placeholder-only cells.
- Playground: the Autosave status reads "Draft restored" after a restore
  instead of "Unsaved changes"; the Schema builder's Zod paste tab says
  that pasted code runs in the page and its View code list includes
  `ImportModal.tsx` and `parseZod.ts`; the Perf demo's inputs follow the
  theme; the light theme's eyebrow (6.76:1) and muted text (4.88:1) clear
  the AA floor; the theme preference is written only when the user
  toggles, so a docs visitor's "auto" survives opening the playground.
- Playground: the Onboarding module's field files, its emergency-contact
  rows, and the CLI command builder wire each error line to its control
  through the shared `fieldA11y` helper, like the other hand-rolled
  demos since 0.22.0; the contacts array's own error line is a live
  region. The command builder's file set ships the helper, so it opens
  in StackBlitz.
- Playground: the generated kitchen sink's input schema carries human
  messages on every check, so an empty submit no longer shows zod's raw
  messages, and the regenerated plain output carries the CLI's new aria
  wiring. `examples/src` is now linted with the library's rule set.

## formstand-cli 0.24.0 — 2026-10-20

### Added

- `--no-live` and `--no-form-prop`: an explicit flag turns the mode off for
  one run when the config file sets `live: true` / `formProp: true`. Before,
  nothing could override a configured mode (`--no-live` was an unknown
  flag).
- JSON Schema mode carries `pattern` and `multipleOf` into the generated
  validator, as `.regex(new RegExp("..."))` and `.multipleOf(n)`. A pattern
  JavaScript's `RegExp` refuses degrades to a TODO instead of a module that
  throws on load. Both, and any `format` outside email/uri/uuid/date, are
  recorded as unmodeled checks, so the generated spec skips its blind round
  trip over them and `--tests` warns on stderr; they were dropped silently
  before. The IR gains `StringChecks.regex` and `NumberChecks.multipleOf`.
- Type mode walks intersections (`A & B`, the merged member set, later wins
  on a collision, a TODO where two members disagree on a key) and
  discriminated unions of object types sharing a string-literal key, to
  the same IR union the zod and JSON Schema walks produce. A union of
  numeric literals names the string-only enum as its reason instead of
  "unsupported union type".

### Fixed

- Type mode had no recursion guard: `type Tree = { value: string; left?:
  Tree; right?: Tree }` expanded to the depth budget (6142 IR nodes, a
  188 KB file, 518 module files). The walk tracks the declared types on the
  current path and cuts a repeat with a "recursive type" TODO, the way the
  zod walker treats its getter idiom. A member typed as the global
  `Function` (no call signature of its own) walked Function.prototype to
  the budget; it now degrades like a method.
- `--type someConst` (a value, not a type) generated an "any" TODO form; it
  is now an error naming the symbol kind. An index signature beside named
  members (`{ a: string; [k: string]: string }`) was dropped without a
  trace; the members bind and a TODO sits on the section, mirrored on
  stderr and above the generated schema.
- OpenAPI 3.0 idioms in JSON Schema mode: `{ $ref, nullable: true }` was
  not nullable (the ref walk returned before the flag applied);
  `{ allOf: [{ $ref }], nullable: true }` lost the outer keywords in the
  merge; `allOf: [{ $ref: StringEnum }]` (the 3.0 way to annotate a ref)
  was "allOf with non-object branches"; `enum: ["a", "b", null]` with
  `nullable: true` (3.0) or `type: ["string", "null"]` (3.1) was a
  "non-string enum" TODO; an `allOf` branch that is itself an `allOf`, and
  `$ref` chains, degraded; `#/$defs/My%20Type` was not percent-decoded.
  All six now walk to the expected IR, and a self-referring `allOf` branch
  is named in its TODO.
- Draft-04 `exclusiveMinimum: true` / `exclusiveMaximum: true` beside
  `minimum` / `maximum` silently read as an inclusive bound; the flag now
  makes the bound exclusive.
- An empty enum list (`enum: []` in a document, `z.enum([])` in a schema,
  which zod constructs and then rejects every value for) emitted a select
  with no option; it degrades to a TODO in both walkers.
- `--out some/dir/` (a trailing separator, or an existing directory) in the
  single-file layout wrote a file literally named after the folder, or
  refused to "overwrite" it. It is refused with an error that says to name
  a `.tsx` file or use `--layout module`.
- `--name profileForm` passed validation and the generated spec rendered
  `<profileForm />`, which JSX reads as a DOM tag; the name must now start
  with an uppercase letter.
- `--force` over a module folder left the previous run's files in place
  silently (a removed section's `sections/GoneSection.tsx` survived and
  still compiled). Files that carry the generator header on their first
  line and are not in the new set are now named on stderr as
  `warning: stale: <path>`, so the leftover is visible. They are not
  deleted: the header says the file is yours to edit, and a folder can hold
  a single-file component from another run under the same header, so
  removal is left to you.
- `--schema constructor` (or `toString`, `__proto__`) resolved a prototype
  member of the component store and generated a degraded form named after
  it; lookups and pointer segments use own keys only, so it reports "no
  schema named".
- A string-literal export name (`export { inner as "my schema" }`) emitted
  `import { my schema } from ...`; it is refused with the rule, for an
  explicit `--export` and for the sole-export fallback.
- The generated spec's blank-submit case picked its control among the
  blank-invalid fields only, so a required "Age" beside an optional "Age"
  in another section made `getByLabelText` throw. Uniqueness is now judged
  against every label the blank render shows, for the label fills too.
- **The plain backend's error lines are described to their controls.** The
  in-file `AutocompleteField`, `TextareaField`, `PlaceholderField` and
  `EnumSelectField`, the union variant leaves, and the module layout's field
  files and array rows emitted a bare `<p role="alert">` with no id and a
  control with no `aria-describedby`, so assistive tech heard the field but
  never its message. The error line now owns `${field.path}-error` and the
  control points at it while the error shows (the same runtime derivation
  the autocomplete datalist id already used, unique per array row with no
  `useId`); `aria-invalid` keeps coming from the prop builders. The kit
  backends were already wired through their own components.

## 0.22.0 — 2026-10-19

### Fixed

- **`useFieldArray` no longer remounts the row you are typing in when rows
  are identical primitives.** With `["", ""]`, a keystroke into row 0 made
  the value-matching pass hand row 0's id to row 1 and mint a new id for
  row 0, so React remounted the focused input. A same-index identity pass
  now runs first, so an edited row keeps its id and duplicates keep theirs.
- **`debounceMs` no longer suppresses blur validation on an untouched
  form.** The reset-protection guard read "values is initialValues" as
  pristine, which is also every form nobody has typed in yet, so a
  required field tabbed through showed nothing. A rebase is now detected
  as the values reference moving onto initialValues since scheduling,
  which only reset and adoptValues produce.
- **`useFormSteps.next()` and `goTo()` no longer apply a stale step** when
  the user presses `back()` while the async step gate is in flight; the
  user's newer position wins and `goTo` returns it.
- **`useMaskedInput` follows the text binding's clearing rule.** Clearing a
  required string writes `""` (clean against a `""` initial, the author's
  message) instead of `undefined`; optional, nullable, and non-string
  fields still clear to `emptyValue`.
- **`clearable` and `emptyValue` read the schema through wrappers and
  unions.** A leaf under an optional object and a field inside a
  discriminated-union variant (`useVariantField`) now report their own
  schema's blank instead of the runtime heuristic.
- **`persistForm` refuses a `null` top-level draft** (an unversioned
  `"null"` or a versioned wrapper holding `values: null`) instead of
  adopting it as the whole values object. Nested nulls stay legal.
- **`handleSubmit` and the action bridge never reject when `process` is
  undefined.** The dev-only "nothing observed the error" warning read
  `process.env.NODE_ENV` unguarded, so in a runtime without a `process`
  global the never-rejects contract broke exactly on the failure path. One
  shared `isDevBuild()` now guards all three sites.
- **Array ops reject tuple paths at the type level.** `arrayPush("pair", x)`
  on a `z.tuple` no longer compiles; it could only ever grow a fixed-arity
  value the schema rejects.
- **`flattenIssues` and the plural error writes scale linearly.** The
  issue grouping rebuilt its accumulator with a spread per issue, so
  `validate()` on 3000 empty rows spent 1.3 s grouping what zod parsed in
  7 ms; it now groups once through a Map. The same per-entry spread sat in
  `validateFieldsAsync`'s in-flight flags and in `addErrors`, which both
  now run one pass over the map.
- **Error keys named after `Object.prototype` members no longer crash or
  leak.** `setError("constructor", "x")`, `addErrors({ constructor: [...] })`,
  and `validate()` on a schema with a `constructor` field threw inside the
  store write (a bare `prev[k]` read `Object` as the previous error list);
  `getFieldState("toString").touched` and the `useField` / `useFieldArray`
  selectors read prototype functions as field state. Every runtime-keyed
  read of `errors`, `touched`, and `isValidating` is now an own-key read.
- **An async field verdict survives an unrelated field's change.** A
  subschema `validateFieldAsync("username")` dropped its result, and
  cleared its in-flight flag, the moment any other value changed while it
  was in flight; it now compares its own slot, so "username taken" lands
  after you move on to `email`. Full-form scopes (an ancestor refine may
  read any field) keep the whole-values compare.
- **`validateFieldsAsync` takes the subschema fast path.** It always parsed
  the whole schema while the sync `validateFields` parsed only the
  requested slots, so `useFormSteps` paid for every other step's fields on
  each `next()` and an async refine on another step's field fired every
  time. The async plural now mirrors the sync routing (all paths extract:
  parse those slots, in parallel; any path bails: one full parse) and
  judges staleness per path.
- **`updateState` values patches release server errors.** A patch that
  carries `values` now runs the same release as `setValues`: entries whose
  value slice changed go, untouched siblings stay. An explicit
  `serverErrors` in the same patch is taken as given.
- **The devtools gates fail closed without a readable `NODE_ENV`.**
  `FormstandDevtools` rendered the full state panel and the zustand
  devtools middleware stayed enabled in a CDN/ESM, Deno, or worker
  production build, because "no `process`" read as a dev build. Both now
  gate on `isDevToolsBuild()`, true only when `process.env.NODE_ENV` is a
  readable string other than `"production"`; the console warnings keep the
  fail-open `isDevBuild()`.
- **Two invalid Dates compare equal, and -0 equals 0, in dirty tracking.**
  A field holding `new Date(NaN)` against an invalid initial read as
  permanently dirty, and `-0` over an initial `0` was dirty while the input
  rendered `"0"` either way.

### Changed

- **Array ops and `useFieldArray` take array paths only.** `arrayRemove`,
  `arrayMove`, and `arraySwap` accepted any `FieldPath`, so
  `form.arrayRemove("name", 0)` on a `z.string()` compiled (and warned at
  runtime), while `useFieldArray(form, "pair")` on a `z.tuple` bound with
  the tuple's element union and `useFieldArray(form, "name")` bound with a
  `never` item. Every array op and the hook's typed overload now constrain
  the path to `ArrayFieldPath<Values, D>`: variable-length arrays, optional
  and nullable included, tuples and scalars excluded, template paths like
  `` `rows.${number}.tags` `` kept. Type-level only: the code it rejects was
  already a runtime no-op or a schema failure. `ArrayFieldPath`,
  `ArrayItemOf` (the one item type, tuple arm included, now shared by the
  core and the hook), and the form-level `ArrayPathsOf<F>` are exported
  beside `PathsOf`.
- **`PathsAccepting` and `SelectValueAt` are actually exported**, as the
  bound-components entry below says they are; `BoundUseFields` and
  `BoundUseVariantField` join the other `Bound*` types.
- **`FormstandDevtoolsProps` carries the form's depth.**
  `<FormstandDevtools form={createForm(s, { pathDepth: 12 })} />` was a
  type error against the depth-less `Form<TSchema>` prop; the props now
  take `D extends PathDepth = DefaultPathDepth`. Widening only.
- **Bound components type their `path` by value.** `TextField` accepts
  string-valued paths, `NumberField` number-valued, `DateField` Date-valued,
  `CheckboxField` boolean-valued, `SelectField` string-valued (optional and
  nullable fields qualify everywhere). `<TextField path="age" />` on a
  `z.number()` used to compile and store `"42"`; it is a compile error now,
  as `textInputProps(useField(form, "age"))` always was. Type-level only:
  the code it rejects was already a runtime bug. `PathsAccepting<F, V>`
  and `SelectValueAt<F, P>` are exported beside `PathsOf`.
- **`SelectField` checks its options against the field.** An option whose
  `value` is not in the path's `z.enum` is a compile error at the option;
  a free `z.string()` path still takes any string. `SelectFieldProps` is
  now generic over the form and the path (`SelectFieldProps<F, P>`) rather
  than the option value type.
- **`fillFields` types each value from its key**, the contract `fillField`
  already had; a wrong-typed fixture value is a compile error.
- **`persistForm`'s `apply: "edit"`** is the new spelling for "load the
  draft as an edit, dirty against the initial values". `"restore"` keeps
  working as an alias; it collided with `form.restore(snapshot)` and with
  the former `restore()` method.

### Docs

- Every em dash is gone from the documentation pages and the playground
  sources (comments included, since they show in the View code panel).
- API pages match the shipped surface: `useFields`, `useIsValidating`,
  and `usePersistForm` rows; `firstError` on `UseFieldReturn`; `path`,
  `firstError`, `setError`, `clearError` on `UseFieldArrayReturn`;
  `addErrors`, `SubmitOptions`, and the `devtools` option on the API
  index; the missing exported types and the `formstand/testing` subpath
  on the utilities page.
- The ssr.md provider snippet destructures `Provider` (there is no
  `FormProvider`); components.md documents why a reusable field component
  must be generic over its value type; multi-step.md notes that
  `useFormSteps` memoizes on the steps array's identity.
- CLI pages: a `--tests` flag row, the current version floors in the CLI
  README, three input modes everywhere, and a working link for the UI-kit
  matrix.
- Playground: "Open in StackBlitz" seeds a project that installs and boots
  (vite and plugin-react agree, react-dom is always a dependency), with a
  test pinning the seed to examples/package.json. Array-row errors are
  styled, textareas follow the theme, buttons show a keyboard focus ring,
  row inputs carry aria-labels, and the nested-arrays tab says how to
  start.
- Docs site: reference tables stop stacking at phone width, and the
  dark-mode "Get started" button meets AA contrast.

## formstand-cli 0.23.0 — 2026-10-19

### Fixed

- `--watch` regenerated from a stale module: jiti's runtime module cache
  survives a fresh `createJiti` per run, so a field added while watching
  never reached the output. The loader now disables that cache.
- The config file's `tests` block (`runners`, `renderWrapper`,
  `playwright.baseURL` / `route`) was read and then dropped as an unknown
  key, so it never reached the spec emitter. It is now validated with the
  same loud errors as the other keys and applied: `runners` is the
  `--tests` default, kit specs render through the configured wrapper, and
  the Playwright spec is emitted when a base URL is configured.
- Generated specs no longer fail on their own valid sample. A number
  bounded on both sides by an exclusive window narrower than one unit
  (`z.number().gt(0).lt(1)`) sampled the bound itself (0); it now samples
  the midpoint (0.5), and the bound probe fills distinct bad and good
  values. A schema with a degraded leaf (a `z.record`, a callable, an
  unsupported kind) emits its round-trip case as `it.skip` with a comment
  naming the path, since the stand-in's text sample can never parse.
- The module layout's field file for a degraded leaf (for example a
  `z.record`) did not compile: the bound hook inferred the real value type
  and spread it into a text control. The binding is now pinned to the text
  control's value type, with the TODO kept above it.
- OpenAPI 3.0 discriminated unions: a branch tag spelled as a single-value
  `enum` (3.0 has no `const`) or supplied only through
  `discriminator.mapping` degraded to a string. All three spellings now
  walk to the same union, and a branch that still lacks a tag is named in
  the TODO.
- Every walker TODO (unsupported zod kinds such as `z.record`, callable
  types, non-string enums, recursive schemas) is now mirrored on stderr as
  `warning: field "<path>": <todo>`; only the depth, truncation, dotted-key,
  and dropped-default degradations were mirrored before.
- Type mode: a function-typed member was dropped silently (the generated
  schema lost a key of the type it mirrors); it now becomes the
  string-plus-TODO placeholder. An index-signature-only object type
  (`Record<string, number>`) walked to an empty section and an empty
  `z.object({})`; it now degrades to a TODO like `z.record` does.
- Discriminant-only union variants (a branch with no fields beyond the
  tag) emitted an empty `{x.value === "pickup" && (<></>)}` block in every
  kit and in the module layout. The block is replaced by a one-line comment
  naming the variant.
- Generated probe-case titles were duplicated when two sections shared a
  field label; a repeated label now carries its path in the title
  (`Email (billing.email) rejects ...`).
- Plain single-file output did not compile for any degraded leaf (a
  `z.record`, `z.bigint`, `z.lazy`, `z.any`, a non-string literal or enum,
  `z.map`): the stand-in was bound as `<TextField path="meta" />`, and the
  library's bound components now type `path` by value, so a non-text leaf is
  a compile error. The stand-in now renders an in-file `PlaceholderField`
  bound through `useField` pinned to the text control's value type, the TODO
  kept above it. Degraded leaves inside union variants are pinned at their
  hoisted binding in every single-file backend (the kits failed there too).
- `z.coerce.number()` / `.date()` / `.boolean()` emitted a typed control
  whose path the input type (`unknown`) refuses, in both layouts. Coerced
  schemas now degrade to a TODO stand-in naming the reason.
- The module layout bound a degraded leaf inside an array row (an object
  row, a tuple row, a union row) and in a union section without the field
  file's pin, so those files did not compile. Every row and variant binding
  now carries the same cast, and the section file imports the type. A
  variant whose only field is degraded also gets the fragment its TODO
  comment needs (two JSX nodes under `&& (...)` did not parse).
- `z.enum(Color)` / `z.nativeEnum(Color)` over a TypeScript enum did not
  compile in the plain single-file layout: `SelectField` checks each option
  literal against the field's type, which is the enum itself. The walker
  marks such enums and plain renders them through an in-file
  `EnumSelectField` on the raw `selectProps` builder, options unchanged.
- The generated spec's "filled with valid values" round trip ran live over
  checks the walker never modeled (`.regex()`, `.startsWith()`,
  `.multipleOf()`, a `.refine()`, `z.date().min()`, formats such as
  `z.ipv4()`), and failed on its own sample. The walker now records the
  unmodeled check kinds per path, the case is emitted as `it.skip` with the
  paths and reasons in a comment (as it already was for degraded leaves),
  and `--tests` mirrors each on stderr. The emitted schema is unchanged.
  The method-form `.email()` / `.url()` / `.uuid()` are now modeled like
  `z.email()` (blank-invalid, a format probe, the format in the schema).
- Security: schema text could break out of a `//` comment into generated
  TypeScript. A JSON Schema `$ref` or `type` string carrying a line
  terminator (`\n`, `\r`, U+2028, U+2029) reached `// TODO: ...` lines in
  the emitted schema and module field files, so the text after the
  terminator became code (a `$ref` of `"#/x\n  injected: z.string(), //"`
  minted a real property). Every comment and every stderr warning built
  from schema text now collapses line terminators to a space, so a hostile
  document can neither add code nor forge a `wrote ...` line.
- An enum option or union tag containing `"` or `\` broke the generated
  spec's valid-values literal (interpolated raw where everything else was
  JSON-quoted).
- Module layout file names that differed only in case (`email` / `eMail`
  to `EmailField.tsx` / `EMailField.tsx`) were one file on Windows and
  macOS, the second overwriting the first. Component names are now deduped
  case-insensitively (`EMailField2`).
- The `--template` with `--layout module` error no longer promises module
  support; it says templates apply to the single-file layout only.

### Changed

- Optional and nullable objects start empty. `billing: address.optional()`
  used to seed `{ street: "", zip: "" }`, so a blank form carried a billing
  object nobody filled and could not submit; it now seeds `undefined`
  (nullable: `null`), like an optional union. This is a behavior change for
  generated forms: an untouched optional section passes validation on
  submit. Paths under it stay addressable and materialize on the first
  write, the `initialValues` cast is no longer forced by their members, and
  the generated spec's blank-submit case no longer lists them.
- The module layout's form body is emitted in schema order, interleaving
  root fields and sections as declared, instead of all root fields first and
  every section after.
- The generated-file header now reads
  `// Generated by formstand-cli: edit freely, this file is yours.`; it and
  every other emitted string (TODO text, spec titles, help, wizard labels,
  error messages) no longer contain an em dash.

## 0.21.0 — 2026-09-23

### Fixed

- **`updateState` clears the array op log before notifying subscribers,
  not after.** Row-id derivation runs synchronously inside the store
  notification, so a values patch that wrote back an array reference an
  earlier `arrayRemove`/`arrayMove` had consumed (a snapshot of values
  taken before the op) could chain that op's stale record against it
  during the notification and remint or misassign row ids; the log was
  then cleared too late to matter. `setValues` and `adoptValues` already
  cleared first; `updateState` now runs its updater against the current
  state, decides, and clears before `setState`. Same semantics otherwise.

### Changed

- **`parsePath`'s cache is an LRU.** It used to clear wholesale at 4096
  entries, so an app whose live path set exceeded the cap re-parsed every
  path after each reset; now a hit refreshes recency and an overflow
  evicts the oldest entry. Same correctness, no re-parse storms.
- `persistForm` and `useField`'s validation debounce share one internal
  `createDebouncer` (trailing-edge, cancel-then-reschedule). No behavior
  change; the fire-time guards in `useField` are unchanged.

### Docs

- The state page spells out the `diff()` / `dirtyFields()` key-set rule:
  an object whose leaves compare equal but whose key set differs reports
  the object itself (the root reports `""`), so the list always agrees
  with that path's dirty flag.

## formstand-cli 0.22.0 — 2026-09-23

### Added

- **`--path-depth N`.** The typed-path budget as a per-run value (1 to
  25, default 9, formstand's own). Every boundary the generator draws
  moves with it, in both layouts: which leaves bind and which degrade
  to a TODO, the stderr warnings, the config override validator, and
  the generated tests. The emitted form carries the same number as
  `createForm`'s `pathDepth` option (`useForm(schema, { ..., pathDepth:
  12 })`, or in the module layout's `hooks.ts`), every typed `form` prop
  reads `Form<typeof schema, 12>`, and the generated spec's own
  `createForm` says it too, so the library's `FieldPath` union and the
  generator agree. Without `--max-depth` the walker budget derives from
  the new value (`N + 2`), so the flag alone walks deep enough. At 9 the
  flag is a no-op and the output is byte-identical. The depth-warning
  text now names the flag. Internally the budget is threaded as a value
  through every emitter (`EmitFormOptions.pathDepth`,
  `applyFieldOverrides`'s fifth argument, `collectOptionsProps`'s second),
  and `overDepthBudget` / `overBudgetFieldPaths` take it explicitly.
- **Module layout: unions and tuples nested inside object sections
  generate.** They used to degrade to an "only top-level unions are
  generated" TODO while the single-file layout bound the same shape.
  Now a union or tuple at a static path inside an object section binds
  inside that section's component, exactly as a row's union or tuple
  binds inside its Row: the discriminant and common keys on the bound
  field hook, variant-only keys on the bound variant hook (dotted
  sub-paths for variant containers), tuple positions at their static
  indices, hooks hoisted into the section component, and an optional
  or nullable union clearable from its select. Var names dedupe across
  every container in the section (`kind`, `kind2`). Sections without a
  nested container emit byte-identical output.

## formstand-cli 0.21.0 — 2026-09-23

### Added

- **Check-metadata enrichment.** The IR now carries bounds: `.min()` /
  `.max()` / `.length()` on strings and arrays, `.min()` / `.max()` /
  `.gt()` / `.lt()` and `.int()` (or `z.int()`) on numbers, captured by
  the zod walk, and `minLength` / `maxLength`, `minimum` / `maximum` /
  `exclusiveMinimum` / `exclusiveMaximum`, `minItems` / `maxItems`, and
  `type: "integer"` captured by the JSON Schema front-end. When a bound
  repeats, the tightest wins. Nothing changes in the controls; the
  schema emitted for type and JSON Schema inputs round-trips the bounds
  (`z.string().min(3).max(9)`, `z.number().int().gt(0)`,
  `z.array(...).min(1)`), and the generated tests derive from them: a
  string with a minimum length and an array with a row minimum join the
  blank-submit assertions, each bounded string or number gets a probe
  that rejects a value just past its tightest edge and accepts one
  inside it, and the valid-values literal honors every bound (strings
  stretch to the minimum, numbers sit at the lower edge, arrays carry
  the minimum rows). The repo's executed spec covers all three shapes.

### Changed

- `emitZodSchema` output for a bounded field changes accordingly (a
  `.positive()` number now emits `z.number().gt(0)`, for instance). The
  `GeneratedTestPlan` gains `arrayMinPaths` and `boundChecks`.

## formstand-cli 0.20.0 — 2026-09-18

### Added

- **Generated tests: `--tests vitest|jest|playwright`.** A spec emitted
  BESIDE the component, derived from the same schema walk so the two
  cannot drift. The component spec proves the validation and submit
  paths: store-level cases ride `formstand/testing` (blank submit
  reports every blank-invalid field; a valid fill round-trips
  `schema.parse`; string formats reject and accept their samples), and
  two render cases prove the DOM wiring by label through the
  aria-invalid contract. The Playwright spec drives the same flows by
  role and label, emitted only when the config's
  `tests.playwright.baseURL` exists. Honest edges by design: presence
  assertions only (never zod's default prose), kit output without
  `tests.renderWrapper` emits its render cases as `it.skip` with a
  stderr warning, `--live`/`--form-prop` skip the render layers with
  the reason, and an async schema emits its submit cases fully written
  but `it.skip`, naming the IO to stub. Config gains the `tests` block;
  specs need `--out` and formstand 0.20 (`formstand/testing`). The
  emitted spec is EXECUTED against the library source in the repo's own
  suite, not just typechecked.

## 0.20.0 — 2026-09-18

### Added

- **`useMaskedInput(field, { parse, format })`.** The raw-text editing
  pattern behind `useNumberInput`, generalized to any parsed/formatted
  value (phone, currency, locale formats): partial entries stay visible
  as local text without touching the form, keystrokes that parse push
  the REAL value immediately (the schema validates data, never display
  text), `"empty"` writes the field's schema-aware `emptyValue`, blur
  snaps the display to `format(value)`, and an external write wins over
  local text. Recipes gains a phone-mask walkthrough.
- **`formstand/testing`: drive a form in tests the way the hooks do.**
  `fillField` writes and validates under the CHANGE gate (no-op guard
  included), `blurField` marks touched and validates under the BLUR
  gate, `fillAndBlurField` is the edit-then-leave a user performs,
  `fillFields` applies a fixture object through the full recipe, and
  `submitForm` hands back the `SubmitResult` to switch on. Tests using
  the imperative `form.setValue` were skipping the validation gates by
  design; these helpers restate `useField`'s own recipes over the core
  API, so a store-level test sees exactly what a rendered input would —
  without mounting one. Framework-agnostic; new Testing forms guide.
- **Variant sub-paths: `useVariantField`'s field argument is a PATH.**
  `useVariantField(form, "payment", "billing.zip")` reaches inside a
  variant-only object and `"span.0"` binds a variant-only tuple
  position — the last shape the typed paths could not carry. The field
  offer is `VariantFieldPath` (exported): every member's `FieldPath`,
  minus paths rooted at a common key (those bind with plain `useField`,
  the discriminant included), riding the same leaf classification,
  tuple positionality, and depth budget as everywhere else. The value
  distributes over the members that resolve the path, widened with
  `| undefined` as before; `VariantFieldValue` now derives through
  `FieldValue`, and the runtime is unchanged (the joined path always
  worked — only its type was unreachable).

- **`useFormSteps(form, steps)`: the multi-step story.** One form, one
  schema, and per-step validation scopes: `next()` validates the current
  step's fields (async refines included; the full schema parses, so
  cross-field rules inside a step fire, with errors scoped to the step)
  and advances only on clean, marking errored fields touched exactly
  like a failed submit; `back()` never validates; a forward `goTo()`
  validates every step on the way and lands on the first one that
  fails, so clickable step headers cannot skip past an invalid step.
  `steps` is index-aligned live status (`name`, `visited`, `hasErrors`)
  for progress UIs. The step index is React state on purpose — it is
  navigation, not form data. `createFormHooks` binds it as
  `use{Name}Steps`, and the docs gain a Multi-step forms guide.

## 0.19.0 — 2026-09-17

### Added

- **The React 19 form-actions bridge.** `useFormAction(form, onValid,
  options?)` returns an action for `<form action={...}>` that validates
  first and hands the handler parsed `z.output` data (plus the raw
  `FormData` last, for file pickers and uncontrolled co-inputs) under
  the full submit lifecycle — isSubmitting/submitCount, errors written
  and marked touched on failure, `onInvalid`/`onError` mirroring
  `handleSubmit`, the same dev warning when a failure resolves
  unobserved, and a reference-stable identity. `useFormActionState(form,
  action, initialState, options?)` is `useActionState` with
  schema-validated data: the handler's `(prevState, data, formData)`
  shape lets a `"use server"` function slot straight in, and invalid,
  skipped, or throwing submissions keep the previous state, because
  field errors already live in the form store. Client-side integration
  by design: no-JS progressive enhancement bypasses any client wrapper,
  so that path validates server-side with the same zod schema.

## 0.18.0 — 2026-09-17

### Changed

- **`PersistHandle.restore()` is now `load()`** (breaking). The method's
  DEFAULT application is `adoptValues` — a rebase that reads clean — and
  the old name promised the setValues semantics it only has under
  `apply: "restore"`. The name now describes what it does; the `apply`
  mode names are unchanged. `usePersistForm`'s handle follows.
- **Cleared inputs write `emptyValue` whenever the schema accepts it.**
  `textInputProps`/`selectProps` (and the bound `TextField`/`SelectField`)
  used to write the empty value only for nullable fields, so clearing
  `z.string().optional()` left `""` behind — a documented asymmetry that
  kept the field dirty against an `undefined` initial and made an optional
  enum select unclearable. Clearing now writes `undefined` for optional
  and defaulted fields and `null` for nullable ones; a REQUIRED string
  cleared to `""` still stays `""`, so the schema judges a visible value
  instead of a hole it rejects. `SelectField`'s empty option is
  accordingly selectable for every clearable field, not just nullable
  ones.

### Added

- **`field.clearable`** on `UseFieldReturn`: whether the schema accepts
  the field's `emptyValue` (optional, nullable, or defaulted),
  introspected from the zod schema with the same shallow walk as
  `emptyValue` so the pair can never disagree. Schema-less forms fall
  back to the null-initial heuristic. **`isClearableSchema(schema)`** is
  the exported rule behind it, next to `emptyValueForSchema`.

## formstand-cli 0.19.0 — 2026-09-18

### Added

- **Containers inside union variants generate.** The generator's last
  TODO class: an object or tuple nested in a variant flattens to its
  scalar leaves, each bound as a dotted variant sub-path
  (`useVariantField(form, path, "billing.zip")`, formstand 0.20+) — in
  both layouts, every emission site (static unions, union rows, union
  row-object fields, unions under nested arrays), with joined labels
  ("Billing Zip") and the kit number-props hoists riding along. Depth
  is judged on the full bound path (a too-deep leaf keeps the depth
  TODO), and an array or union inside a variant still degrades — their
  bindings need hooks and row machinery of their own.

## formstand-cli 0.18.0 — 2026-09-17

### Changed

- **Generated kit adapters clear through `field.clearable`.** The
  emitted text and select bindings wrote the empty value only for
  nullable fields, mirroring the library's old rule; they now write
  `field.emptyValue` whenever `field.clearable` says the schema accepts
  it, so generated optional fields clear to `undefined` instead of
  holding `""`. Kit output therefore needs formstand 0.18; regenerate
  to pick the rule up, or keep the old adapter — both compile.

## formstand-cli 0.17.0 — 2026-09-17

### Added

- **Containers inside array rows generate.** The remaining row-shape
  TODO matrix is gone (formstand 0.17 types the paths): a tuple as the
  row item or as a row-object field binds its positions inline at static
  sub-indices (`points.${index}.0`, `segments.${index}.span.1`); a
  discriminated union as a row-object FIELD binds on the holed template
  (`invoices.${p0}.pay`), optional/nullable ones keeping the clearable
  select; an array-of-arrays item extracts an inner Rows component; and
  the same shapes under nested arrays work at any depth, union items
  included (`teams.${p0}.methods.${index}`). Single-file extracts a
  child component per site that needs hooks (rows render inside
  rows.map); the module layout binds in the Row component, which already
  is one. The one shape that still degrades to a TODO is a container
  inside a union variant — binding it needs variant sub-paths the
  library does not type.

## 0.17.0 — 2026-09-17

### Added

- **`form.addErrors(errors)`.** The merge-many sibling of `setError`:
  takes a server response's own runtime-keyed error map as-is and merges
  it into the server channel — no per-key `FieldPath` cast, no
  `setErrors` wholesale replacement. An empty array removes its key,
  like `setError`. The docs' own examples now use it.
- **`SubmitOptions.onError` and a dev-mode swallowed-failure warning.**
  A throwing submit handler resolves `{kind: "error"}` writing no state
  anywhere, so the fire-and-forget `handleSubmit` form could swallow a
  save failure completely — button re-enables, zero feedback. `onError`
  is the save-failure hook mirroring `onInvalid`, and dev builds warn
  when an unobserved handler failure resolves without one.
- **`useFieldArray` parity with its siblings.** The return gains `path`,
  `firstError`, and the array-level server channel (`setError` /
  `clearError`) — a "too many rows" verdict from the API is set and
  cleared from the hook that owns the array. Custom `FieldArrayFormApi`
  implementations opt in via the optional `setError`/`clearErrors`
  members (same contract as the optional `validateField`).
- **`useIsValidating(form, path?)`.** The boolean-only in-flight flag,
  form-level (whole-form pass or any field) or scoped to a subtree —
  previously reachable only through a selector, asymmetric with
  `useIsSubmitting`.
- **`usePersistForm(form, options)`.** The React lifecycle wrapper
  `persistForm` was missing: owns the mount/dispose effect (StrictMode
  safe), returns a reference-stable handle safe to close over in submit
  handlers, and reads options when the subscription starts (the
  `useForm` locked-options rule).
- **`createFormHooks` binds the newer hooks.** `use{Name}Values`,
  `use{Name}Fields` (position-typed like the plain `useFields`), and
  `use{Name}IsValidating` join the factory.

### Fixed

- **`numberInputProps` keeps the value on a partial entry.** The
  `type="number"` builder wrote `emptyValue` for BOTH empty and invalid
  text, so a transient "-" or "1e" nulled the field mid-keystroke
  (error flash, dirty flip) — diverging from `useNumberInput`'s
  deliberate keep-the-value semantics. Invalid now keeps the stored
  value; empty still clears. (Browsers report `""` for badInput on
  number inputs, so `useNumberInput` remains the binding that preserves
  every keystroke.)
- **Tuples resolve positionally in the typed paths.** Tuples fell into
  the generic-array arms of `FieldPath` and `UnionValueAt`, which union
  every element — so nested paths under heterogeneous tuples were
  rejected (`"hetero.0.a"` unbindable), out-of-range indices
  (`"coord.5"`) accepted with a lying element type, and a discriminated
  union below a tuple position unbindable through `useVariantField`.
  Both types gained a tuple arm keyed on the literal indices; `"coord.0"`
  spellings the CLI generates are unchanged.
- **Platform containers are path leaves.** `File`/`Blob` (matched
  structurally, so no DOM lib requirement), `Map`, `Set`, `WeakMap`,
  `WeakSet`, `Promise`, and functions no longer descend as records:
  bogus sub-paths like `"file.name"` or `"meta.size"` used to
  type-check, and a `setValue` through one would have spread the
  instance into a plain object.
- **Literal dotted keys are no longer offered as paths.** A key named
  `"a.b"` appeared in `FieldPath` but resolved to `never` (the runtime
  walk splits on `"."`), so the offer was the lie; it is now excluded
  where it is offered rather than where it resolves.
- **`validateField` no longer crashes on prototype-key paths.** The
  schema walk read the ZodObject shape with a bare index, so a
  runtime-built path like `"user.constructor.x"` (server error fields
  mapped onto `validateField`) resolved Object's constructor as a
  "schema" and threw — and the subschema cache kept the poisoned entry.
  Both walks now do own-key reads, like every other walk in the library.
- **Persist discards version-downgrade drafts instead of adopting the
  wrapper.** A draft written with `version: n` is a `{__v, values}`
  wrapper; if the app later shipped without the `version` option, the
  wrapper's keys evaded the shape guard and the wrapper OBJECT became
  the form's values, then re-persisted. A versioned draft under a
  version-less config is now discarded like any other draft the config
  cannot vouch for.
- **Debounced validation no longer survives `reset()`.** A pending
  debounce timer fired after `reset()`/`adoptValues()` and re-committed
  errors onto the pristine form. The fire now bails when the form is
  pristine (values is the initialValues reference) or when the path's
  value changed since scheduling; an unrelated field's edit inside the
  window still lets the pending validation run.
- **Array ops accept a null-valued nullable array.** `arrayPush` on a
  `.nullable()` array field holding `null` warned and silently no-op'd,
  while `undefined` created the array — even though the op item types
  are built on `NonNullable<...>` precisely so nullable arrays accept
  ops. Both empties now start the op from `[]`.

### Changed

- **Awaited async validation is typed settled.** `validateAsync` and
  `validateFieldAsync` (and `useField`'s `validateAsync`) resolved a
  union carrying a `"pending"` arm that can never occur — the promise IS
  the pending state — forcing every exhaustive `switch` to carry a dead
  case. All three now resolve the `Settled*` result types
  `validateFieldsAsync` always had. A `switch` that handled `"pending"`
  on an awaited result will now fail to compile; delete the dead arm.

## formstand-cli 0.16.0 — 2026-09-16

### Added

- **Union array rows generate.** A discriminated union that is an
  array's row item — the shape the airfield-maps trial hand-wrote — now
  compiles to a `{Stem}Row` component per row instead of a TODO, in
  both layouts: the discriminant and common fields bind with the field
  hook, variant-only fields with the variant hook, all on the
  row-indexed path (`methods.${index}`), with the same conditional
  variant blocks, fragment elision, and hoisted number-props hooks a
  static union gets. Needs formstand 0.16 for the row-indexed variant
  path types. A union or tuple nested as a FIELD inside a row object,
  and a tuple row item, keep their TODOs.

## 0.16.0 — 2026-09-16

### Added

- **`useFields`: composite fields.** One control backed by several schema
  paths (a coordinate pair behind a DMS input, a range, a date span)
  binds them in one call: `useFields(form, ["latitude", "longitude"])`
  returns the position-typed tuple of full field bindings plus the
  combined view — `error` merged in path order and deduped (a
  cross-field `superRefine` stamping both paths reads once),
  `firstError`, any-of-them `touched`/`dirty`/`isValidating`, and one
  `onBlur` covering every path. The paths tuple must be render-stable;
  React itself throws its hooks-count error otherwise, at the exact
  render that broke the contract.
- **`field.firstError`.** The first error message or `undefined`, derived
  on `UseFieldReturn` — the display shorthand every consumer (and every
  generated kit adapter) re-derived by hand as `error?.[0]` with an
  empty-array guard. `{field.firstError}` is now the whole helper line;
  the full `field.error` array is unchanged beside it. The CLI keeps
  emitting its own helper for now so generated code stays runnable on
  older formstand; a future major of the generated adapters can lean on
  this instead.

### Fixed

- **`useVariantField` accepts row-indexed union paths.** A discriminated
  union that is an array's row item was unbindable: `UnionValueAt`
  resolved paths through `keyof` only, so any array-index segment (a
  template `` `pavements.${number}` `` or a literal `"pavements.0"`)
  collapsed the variant-key set to `never` and the `field` argument
  rejected everything. The type machinery now resolves the array element
  through numeric segments, so a row component binds
  `useVariantField(form, `` `pavements.${index}` ``, "designator")` fully
  typed, in both the plain and the `createFormHooks`-bound flavors.
  Runtime behavior was always correct; only the types refused. Found by
  the airfield-maps trial, whose generated TODO pointed at exactly this
  call.

## formstand-cli 0.15.0 — 2026-09-16

### Changed

- **`--form-prop` is single-file only.** With `--layout module` the
  fields are pre-wired to the module's own singleton, so the `form`
  prop was decorative when it told the truth and silently split state
  when it lied (the dev-mode guard existed to catch the lie). The CLI
  now rejects the combination with the fix in the message: the page
  already owns the module's form by importing the exported instance and
  driving it directly. The wizard stops asking the question under the
  module layout, and the playground's command builder disables the
  checkbox. The programmatic `emitModuleForm` surface keeps the option
  for callers who accept the singleton contract knowingly.

### Fixed

- **The array-row union TODO gives honest advice.** The single-file
  spelling claimed the union was "not supported"; the module spelling
  recommended a `useVariantField` call that did not typecheck before the
  library fix above. Both now describe the working binding and name the
  formstand 0.16+ floor for row-indexed union paths.

## formstand-cli 0.14.0 — 2026-09-10

### Added

- **`component: "textarea"` in the config `fields` block.** The second
  override flavor: a multi-line control for string fields, the binding
  unchanged. Each kit renders its own control (mui `TextField multiline`,
  mantine/chakra/shadcn `Textarea`, antd `Input.TextArea`, plain a native
  `<textarea>`), and it composes with `span` in one entry, so a
  `span: "full"` cover letter can finally look like one. `optionsProp`
  and enum targets are rejected loudly.
- **JSON Schema defaults and string formats reach the generated
  validator.** A document `default` now emits `.default(value)` in the
  generated zod schema beside the `initialValues` seed it already fed,
  and `format: email`/`uri`/`uuid` emits `z.email()`/`z.url()`/
  `z.uuid()` while the control stays a text field. The emitted schema is
  the runtime source of truth, so it no longer drops contracts the
  source document carried. Note zod's `.default()` makes the input
  optional by design.

### Fixed

- **An optional union starts empty and its select can clear it.** An
  optional/nullable discriminated union was seeded with its first
  variant, so an untouched form submitted a variant the user never
  chose, and the discriminant select offered no way back. The union now
  starts `undefined`/`null`, and its select reads the discriminant but
  writes the whole union: the empty choice clears it, a tag starts that
  variant blank. mui's select gains an explicit None item; shadcn's
  Radix select cannot hold an empty item, so there the fixed seed alone
  closes the phantom-submit bug. Required unions are unchanged.
- **Array add buttons read as the action they perform.** "Add
  references" becomes "Add reference": a conservative singularizer on
  the label's last word, with irregulars passing through unchanged.
- **A union variant with one field no longer wraps it in a fragment.**

## formstand-cli 0.13.0 — 2026-09-03

### Added

- **JSON Schema and OpenAPI inputs.** A `.json` input file is read as a
  bare JSON Schema (2020-12) or an OpenAPI 3.x document: a third
  front-end into the same IR, following type mode's path, so the CLI
  generates the zod schema beside the component (`--schema-out` places
  it; `--layout module` makes it the module's `schema.ts`). The new
  `--schema` flag selects inside the document: a component schema name,
  or a full `#/...` JSON pointer that can reach an operation's request
  body. What translates: `properties`/`required`, `enum`/`const`,
  `oneOf` string consts, discriminated `oneOf` into `useVariantField`
  unions, `allOf` object merging, `$ref` chains, `prefixItems` tuples,
  `format: date`/`date-time` as date fields, primitive `default`s into
  `initialValues`, `description` as helper text, `title` as the label,
  and every nullable dialect (3.1 type arrays, 3.0 `nullable: true`,
  `oneOf` with a null branch). Everything else degrades to the loud TODO
  fallback; Swagger 2.0 and YAML are refused with conversion hints. The
  wizard understands `.json` inputs too, asking `--schema` in place of
  the zod-or-type question.

### Fixed

- **A PascalCase schema export no longer collides with its module type
  alias.** `export const MySchema` derives the form name MyForm, whose
  schema type alias was also named MySchema, so the module barrel
  exported two different MySchemas (the value from `schema.ts`, the type
  from `types.ts`) and the generated `index.ts` failed to compile with
  TS2308. The alias now yields the colliding name to the user's value
  and becomes `MySchemaType`, both in `types.ts` and in the
  `--form-prop` component that consumes it.

## formstand-cli 0.12.0 — 2026-08-18

### Added

- **`--wizard`: the flag questions asked one at a time.** Which file, zod
  export or TS type, which kit, layout, section chrome, columns, name, and
  where to write — Enter accepts the default on every question, invalid
  answers re-ask, and an existing output target offers `--force` on the
  spot. The interview ends by printing the composed `formstand-gen`
  command before running it, so the run is reproducible without the wizard
  from then on. Strictly opt-in (never a TTY sniff, and the flag runs
  alone), prompts on stderr so stdout output stays pipeable, answers
  pipeable on stdin, and zero new dependencies: numbered readline lists,
  not a prompts library.
- **Per-field layout placement: `span` in the config `fields` block.** With
  `--columns 2|3`, `"employment.notes": { span: "full" }` gives a field the
  whole row and `{ span: 2 }` two of three columns; it composes with an
  autocomplete override in the same entry. Each backend emits the span in
  the dialect its section grids already use (mui `Grid` size objects, with
  the legacy `item xs/sm` spelling on mui@5/6; mantine `Grid.Col` span
  objects; antd `Col` `xs`/`sm`; shadcn `md:col-span-N`; chakra a `Box`
  with responsive `gridColumn`), so every spelling still collapses to one
  column on a phone. Plain is the one exception, for partial spans only:
  inline styles cannot carry a media query, so a numeric span widens to the
  full row with a comment saying so at the site. A span with no grid to act
  on (a root-level field, array rows, a container, a 1-column form, or a
  module-layout field below a section's direct children) is a loud
  generation-time error, never a silent no-op.

### Fixed

- **Generated bodies indent under their real container.** Panel and
  collapsible chrome nests the body's container deeper than the section tag
  (Card > CardContent > Grid), but cells were emitted shallower than the
  container holding them and array row stacks sat beside their wrapper
  cells instead of inside them. Both layouts now shift bodies to the
  chrome's true depth, so generated files survive a host Prettier pass
  without reflowing. Cosmetic only; the demos regenerate with a
  whitespace-only diff.
- **A union riding a grid cell keeps its vertical rhythm.** Inside an
  object section at `--columns 2|3`, a discriminated union's controls are
  bare siblings in one full-row cell and had lost the spacing the 1-column
  chrome provides; mui and mantine now wrap them in the kit's Stack. antd
  needs no wrapper, since each of its controls is already a vertical Flex.

## 0.15.2 — 2026-08-11

Identical to 0.15.1, republished under a fresh tag. The v0.15.1 tag was
pushed during the August 6 GitHub Actions outage and GitHub dropped the
tag event outright, so the Publish workflow never ran and 0.15.1 never
reached npm. The Publish workflow only fires on tag pushes by design (the
trusted-publishing trust is bound to that trigger), so the recovery is a
new version under a new tag. No code changes.

## formstand-cli 0.11.1 — 2026-08-11

Identical to formstand-cli 0.11.0, republished under a fresh tag for the
same reason as 0.15.2 above: the cli-v0.11.0 tag event was dropped in the
August 6 outage and the version never reached npm. No code changes.

## 0.15.1 — 2026-08-06

### Fixed

- **Tuple element paths type as their exact element.** `FieldValue` resolved
  a path like `"pair.0"` into `[string, number]` through the generic array
  arm, so the value typed as `string | number` instead of `string`. The
  bundled field components hid this by asserting their own value type; the
  raw hooks exposed it, and a CLI module tuple section over a mixed tuple
  did not compile because its per-kind prop builders need the exact element.
  Tuple index paths now resolve positionally. Types only, no runtime change.

## formstand-cli 0.11.0 — 2026-08-06

### Fixed

- **Four edge-config compile and layout bugs in the container migration**,
  all one family: a gate that decides imports or exports did not count every
  shape that renders section chrome.
  - A module union section at `--columns 2|3` rendered its vertical `Stack`
    shell while importing for the grid it no longer renders, a TS2304 in
    mantine and mui output. Imports and shell now derive from one visual.
  - A tuple-only root emitted section chrome (`Typography`/`Title`/`Heading`
    headings, and at `--columns 2|3` the `Row`/`Col` or `Grid` pair) without
    importing any of it; the section-import gate now counts tuples.
  - A module tuple section imported the bound field hook from `hooks.ts`,
    which never exported it for a tuple-only root; the export gate now
    mirrors the tuple section's own import rule.
  - A module nested `<fieldset>` lost its full-row span for the CSS-grid
    backends (plain, shadcn, chakra), collapsing a nested section into one
    grid cell; the span now rides the fieldset whenever no cell wrapper
    exists to carry it.

  The version matrix now generates tuple-only and root-union schemas against
  every kit's real declarations (`cli/matrix/edgeSchemas.ts`), and the CI
  suite grew matching regression tests, so the class cannot ship green again.

### Changed

- **`--columns` output is responsive.** `--columns 2` now means "two columns
  when there is room, one on a phone" in every backend's own dialect: MUI gets
  an `sx` breakpoint object, chakra a responsive `gridTemplateColumns` style
  prop, mantine `SimpleGrid cols={{ base: 1, sm: N }}`, and the inline-style
  backends (plain, antd) a `repeat(auto-fit, minmax(...))` track whose calc
  caps the column count at N while a 220px floor collapses columns that would
  squeeze inputs below a usable width. shadcn already collapsed via
  `md:grid-cols-N`. Fixed grid tracks were why generated multi-column forms
  were unusable on phones; regenerate to pick the new grids up.
- **antd sections lay out with `Row`/`Col`** instead of an inline CSS grid:
  the kit's own 24-column idiom, responsive via `xs`/`sm` props, in both
  layouts. Nested sections, arrays, unions, and tuples ride spanning or item
  `Col`s; a union section keeps its vertical shell, since its children are
  conditional fragments that cannot each be a `Col`. This is also the shape
  that makes a per-field span a one-prop change later.
- **mantine sections lay out with `Grid`/`Grid.Col`** instead of
  `SimpleGrid`: responsive span objects (`span={{ base: 12, sm: 6 }}`), and
  the container that can express a per-field span at all, which `SimpleGrid`
  cannot. Same cell rules as antd: leaves ride item Cols, nested content
  spans, 1-column chrome reads as a `Stack`. The version matrix caught one
  invented prop on the way in (`Grid` has no `gutter` in v9), which is
  exactly the drift it exists to catch.
- **mui sections lay out with `Grid` containers** instead of `sx` CSS grids
  — the same component the hand-written playground demos use — with the
  spelling the pinned major actually accepts: `size={{ xs: 12, sm: 6 }}` on
  v7/v9, legacy `item xs={12} sm={6}` on v5 **and** v6 (v6's size-prop grid
  is the separate `Grid2` import; the matrix against real v6 declarations is
  what established that). 1-column chrome keeps the historical Stack and
  CardContent output.

## 0.15.0 — 2026-08-04

### Fixed

- **`persistForm` no longer applies a draft from a different schema shape.**
  The stored JSON was cast straight to the values type and adopted, so a draft
  written before a schema change rebased the form onto values its own schema
  rejects. Because the default `adopt` mode clears errors and resets the
  baseline, the form then read **clean** while holding them, which is the worst
  version of the failure.

  A draft is now ignored when its shape conflicts with the form's: a path
  holding a string where the form expects an object, an array of strings where
  it expects rows. Only overlapping paths are compared, and only their kinds,
  so a half-filled draft still restores (a draft is work in progress and would
  fail full validation by design), and so does one that filled an optional the
  initial values left empty.

### Added

- **`persistForm`'s `version` option.** Renames and removals are invisible to
  the shape guard above, because JSON drops undefined slots and an absent key
  is indistinguishable from an unfilled optional. `version` covers those: it is
  stored with the draft and a mismatch discards it. Leaving it unset keeps the
  stored format byte-identical, so existing drafts survive the upgrade.

## 0.14.0 — 2026-07-31

### Added

- **`formstand/devtools`**: a form-aware debugging panel, `<FormstandDevtools
  form={form} />`, shipped as a subpath of the existing package so there is
  nothing extra to install and no version to keep in step. It renders one row
  per leaf path with the value, error, and touched/dirty/validating flags;
  surfaces the errors that belong to no field (the root `""` key, array-level
  messages, server verdicts on paths that hold no value yet); shows the two
  error channels separately, including whether a server verdict is visible or
  sitting behind a schema message at the same key; renders `diff()` as a live
  PATCH preview; and wires `snapshot()`/`restore()` to buttons for time
  travel. Renders nothing in production builds, on the same `NODE_ENV` gate
  `createForm`'s `devtools` option uses.

  It complements rather than replaces that option: the Redux DevTools
  extension gives a cross-store action log but only ever sees the merged error
  map, which is exactly the distinction this panel exists to show. Dirtiness
  comes from `getFieldState` so the panel can't disagree with `useIsDirty`,
  and styling is inline so no host stylesheet can restyle it into lying.

## formstand-cli 0.10.1 — 2026-07-30

### Fixed

- **The template-hole regex is linear again** (CodeQL `js/polynomial-redos`,
  high). `pathSegmentCount` strips holes like `${index}` before counting dot
  segments, and its pattern excluded only the closing brace, so an
  unterminated run such as `"${{${{${{..."` rescanned to the end of the
  string from every `${` start: 1.8 seconds at 32k repetitions, growing
  quadratically. Excluding both braces bounds each scan at the next brace
  and makes the same input flat. A hole is always a plain identifier, so
  real paths are unaffected and every committed demo regenerates
  byte-identical. Matters because `formstand-cli/codegen` is the documented
  browser-safe surface: the playground's Schema builder runs it on pasted
  input, and anything built on it may accept a schema it did not author. The
  binary alone was never really exposed, since generating from a hostile
  schema already executes that module.

## 0.13.0 — 2026-07-29

### Added

- **`useFormValues(form)`** — whole-values subscription in render: returns
  the form's current values object, typed `z.input<TSchema>` (structural
  `FormStateApi` forms read `unknown`). Sugar for
  `useFormSelector(form, (s) => s.values)`, reference-compared — the store
  replaces the values object immutably, so the hook re-renders exactly when
  some value changes and never on touched/error/submit churn. The motivating
  case: form values driving derived rendering (a map re-rendering from live
  coordinates). The playground's three whole-values subscriptions (Autosave,
  the MUI checkout's review step, the Schema builder's live preview) now use
  it, and the MUI adapter's number binding now goes through the exported
  `useNumberInput` (as `useMuiNumberFieldProps`) — the same shape
  `formstand-gen --ui mui` emits.

### Fixed

- **Explicit type arguments on a schema-typed form now fail with a readable
  error.** `useField<Values>(form, "email")` (any explicit generics on a
  `Form` — the value type infers from the path, so they were always an
  error) used to resolve onto the schema-less overload and die with a
  baffling `"... not assignable to type 'undefined'"` brand mismatch. A
  trap-guard overload now intercepts that shape and blames the path
  argument with instructions: `Argument of type '"email"' is not assignable
  to parameter of type '"Remove the explicit type argument: a schema-typed
  form infers the value type from the path"'`. Same guard on
  `useFieldArray` (`"... infers the item type from the path"`) and
  `useVariantField` (`"... infers the variant value from the union path
  and field"`). Inferred calls, structural-form explicit generics,
  selector paths, and explicit instantiation expressions
  (`typeof useField<Schema, "name">`,
  `typeof useVariantField<Schema, "payment", "cardNumber">`) are all
  unaffected — the guard's type parameter defaults to an unexported
  sentinel no inferred call can produce.
- **`setValue` with the identical value is now a full no-op.** Writing the
  value already at the path used to rebuild the values object anyway, so
  `useFormValues` re-rendered and `watchValues`/`onValuesChange` fired on
  writes that changed nothing — and a two-way sync that echoes values back
  (each side writing what it just received) recursed until the stack
  overflowed. `form.setValue` now identity-guards (`Object.is`) the write:
  the state reference is unchanged, no dirty/error recompute runs, no
  subscribers fire, and `useField().setValue` skips its revalidation gate
  too (nothing changed, so the current error state already reflects the
  value). The no-op is deliberately FULL: a no-op write also no longer
  releases server errors on the path or clears array-op records — those
  side effects belonged to an actual value change. One carve-out: writing
  `undefined` over an ABSENT key is still a real write (it creates the
  key — `{}` vs `{ nickname: undefined }` differ in key count, which
  dirtiness and the persisted shape observe). `setValues`, `adoptValues`,
  and `updateState` replace wholesale by design and are unchanged.

## formstand-cli 0.10.0 — 2026-07-29

### Added

- **Per-field component overrides — `fields` in `formstand.config.ts`,
  with an `autocomplete` flavor and a generated options prop.** The
  motivating case: an ICAO airport
  field is a plain `z.string()` whose suggestion list is DATA — an airport
  list, not a zod enum — so the CLI emitted a bare text input and the page
  hand-swapped it for the kit's autocomplete on every regeneration. Now
  the config names the field and the component:

  ```ts
  export default defineConfig({
    fields: {
      "icao": { component: "autocomplete", optionsProp: true },
      "crew.*.role": { component: "autocomplete", optionsProp: true },
    },
  });
  ```

  Paths are exact dot paths against the walked schema, `*` matching one
  array-index segment. The semantic is **free text with suggestions** (the
  one autocomplete meaning every kit shares): the field stays a string the
  user can type freely; strict select-from-list remains the enum/Select
  path. Overrides apply to **string** fields (`optionsProp: true` is
  required — there is no other options source; the generated component
  gains `{camelPath}Options: readonly string[]`, e.g. `"crew.*.role"` →
  `crewRoleOptions`, collision-suffixed like every derived identifier) and
  **enum** fields (the select upgrades to a combobox seeded with the enum
  values baked in; `optionsProp: true` REPLACES them with the prop).
  Everything else is a loud generation-time ERROR, exit 1, nothing
  written: an unknown path (with near-miss suggestions), a non-string/enum
  target, a string without `optionsProp`, a walker-degraded or
  over-FieldPath-budget field, an override under a row-nested object with
  `--layout module` (that layout degrades those to a TODO). Per-kit
  bindings, each proven against the real installed `.d.ts` by the matrix:
  MUI `Autocomplete` `freeSolo` bound through the INPUT value
  (`inputValue`/`onInputChange`, so typing and picking both update the
  form); Mantine `Autocomplete` (natively this semantic — value-shaped
  `onChange`, `data` accepts readonly arrays); antd `AutoComplete`
  (value-shaped like its Select, `status` for errors, `id={path}` for the
  focus-helper fallback — no `name` exists); plain, shadcn, and Chakra ride
  an `Input` + native `<datalist>` (shadcn's combobox is a copy-paste
  recipe, not an installable component; Chakra 3's `Combobox` is Ark's
  collection-API compound component — disproportionate for generated
  free-text suggestions, so the DOM-shaped datalist is the honest
  binding). Both layouts thread the options prop root → section → row/field
  files (nested-array extractions included); composes with `--live` and
  `--form-prop` (the props join the same props type); an overridden field
  wins over a custom `--template`'s per-kind renderer (templates own
  per-KIND rendering; an override opts the field out of its kind). Each
  override site carries a short generated comment naming the options
  source. `component: "autocomplete"` is the only flavor this cycle; the
  config shape is a discriminated union so future flavors (textarea,
  slider, ...) slot in. The playground's flight-search demo now generates
  its origin/destination ICAO fields through the override (the suggestion
  list passed by the page).
- **`--live` — live/no-submit scaffold mode** (config key `live`). For
  forms nothing ever submits (a map or preview re-rendering from every
  value change): the submit scaffold — `handleSubmit`, the submit button,
  `useIsSubmitting` — is omitted entirely; the generated component instead
  accepts an optional `onValuesChange?: (values) => void` prop wired
  through `form.watchValues` in a `useEffect` (watchValues has shipped
  since formstand 0.2 and returns its own unsubscribe, so generated output
  keeps a low version floor; the emitted comment names `useFormValues` as
  the post-0.12 render-side one-liner). The root element stays a `<form>`
  (label association, the form landmark, kit chrome unchanged) with a
  `preventDefault` `onSubmit` so the browser's implicit Enter-key
  submission can't navigate the page. The emitted validation mode defaults
  to `"onChange"` — a live consumer wants validity that tracks the values,
  not the library-default `"onBlur"` lag (noted in the emitted comment).
  Kit `Button` imports stay usage-gated: array add/remove buttons keep
  them, an array-free live form drops them. Works with all six `--ui`
  kits, custom `--template`s, and both layouts (`--layout module` defaults
  the singleton's `createForm` mode and rewires the form file; the
  pre-wired hook API is unchanged).
- **`--form-prop` — page-owned-form scaffold mode** (config key
  `formProp`). The generated component's props gain
  `form: Form<typeof schema>` and it stops creating its own form; the
  `useForm` scaffold is still emitted, as an exported `use{Name}Form()`
  hook the page calls — so one instance can feed the generated UI and any
  other consumer (for example, a page-level form driving a map AND
  the form UI). In `--layout module` the component takes the same prop for
  its shell (submit/subscription) while the field hooks stay pre-wired to
  the module singleton — the emitted props comment says to pass that
  exported instance. Composes with `--live`: the component becomes pure
  rendering and `onValuesChange` subscribes to the passed form.
- Internal: the per-kit form shells (single-file backends and the module
  layout) are restructured into shared open/onSubmit/submit-button/close
  pieces, so the submit and `--live` shapes are composed from one
  production and cannot drift per kit. Default-flag output is
  byte-identical.
- **Playground: the two modes as a living demo** — a new Generated tab
  (**Gen: live + form prop**) renders a compact flight-search schema
  generated with `--live --form-prop` (`--ui plain`, single-file,
  committed untouched and drift-checked via
  `scripts/generate-cli-demos.mjs` like the other generated demos) next to
  a hand-written consumer page: the page owns the form via the exported
  `useFlightSearchForm()` hook and a live values panel renders only what
  `onValuesChange` delivers — updating per keystroke, the map-driven case
  in miniature. Smoke-tested in the root suite (mount, type, assert the
  panel reflects the keystroke; no submit scaffold in the output).
- **zod `.describe()` / `.meta({ description })` → generated helper text.**
  The walkers capture a field's description into the IR — zod v4 stores
  both spellings in ONE registry entry (`z.globalRegistry`, surfaced by the
  schema's `description` getter; nothing on `def`), so the rule is simply
  "the last `.describe()`/`.meta()` call wins", and across wrappers
  (`z.number().describe("x").optional()` vs `.optional().describe("x")`)
  the outermost entry present wins. Type mode captures the member's leading
  JSDoc description the same way (and the generated zod schema re-emits it
  as `.describe()`, outermost, so it round-trips). Emission per kit, both
  layouts, union variant fields and tuple elements included: mui routes it
  into `helperText` as `fieldError(field) ?? description` (the error keeps
  the one slot while present), shadcn a muted
  `<p className="text-sm text-muted-foreground">` and antd a
  `Typography.Text type="secondary"` line — each rendered only while the
  error line is not — chakra a `Field.HelperText` under the same guard,
  mantine the native `description` prop (its own slot, coexists with
  `error`), and plain an always-visible `<p className="zf-help">` line
  (formstand's built-in components own the error slot internally).
  Booleans are skipped where the control has no slot (MUI's
  FormControlLabel/Switch, chakra's Switch.Root, antd's bare Checkbox);
  shadcn/mantine/plain booleans render it. Custom templates receive the
  description as `ctx.description` (an expression like `ctx.label`; `""`
  when absent). Description-free schemas emit byte-identical output.
  Adornments from `.meta` (unit prefixes/suffixes) are deliberately NOT
  generated — the four kits' adornment APIs are value-shaped and mutually
  incompatible (InputAdornment / rightSection / InputElement / suffix);
  helper text covers the units case. Visible in the playground: the
  flight-search demo's `cruiseAltitude` now carries `.describe("feet MSL")`.

### Fixed

- **`--layout module`: autocomplete-only schemas now compile for every
  kit.** The module adapter file's import gates missed
  `usage.autocomplete`: a schema whose every string/enum field carries the
  autocomplete override emitted chakra/shadcn adapters using `ChangeEvent`
  without importing it (their override rides the kits' text adapter), and
  the antd adapter's `FieldError` used `Typography` without importing it.
  The single-file backends already gated these correctly; the module gates
  now mirror them (mui/mantine/plain were already correct — mui's
  autocomplete types `SyntheticEvent`, mantine's and antd's are
  value-shaped).
- **`--layout module --form-prop`: the emitted component now warns in dev
  when the passed form is not the module singleton.** The module's field
  hooks are pre-wired to the exported singleton; a different form of the
  same schema compiled and rendered but silently split state (the shell on
  the prop, the fields on the singleton). The generated component now
  compares the prop against the singleton and `console.warn`s outside
  production (`NODE_ENV` gate, same shape as the library's own dev
  warnings), naming the instance to pass. Documented as an emphasized
  contract note in the CLI README's flags section.
- **Override near-miss suggestions no longer offer paths the validator
  would reject.** The "did you mean ...?" candidate list for an unknown
  `fields` path now filters out dot-containing (unaddressable) names,
  walker-degraded leaves, and paths past the FieldPath depth budget — the
  same predicates `applyFieldOverrides` errors on, so a suggestion can
  always actually be used.
- Internal: `ownerHookName` and `hasStaticDescriptions` are no longer
  exported from codegen (no external consumer), and `overridablePaths`
  left the `formstand-cli/codegen` public surface (it is the validator's
  internal near-miss walk).

## 0.12.0 — 2026-07-29

### Changed

- **`useFieldArray` ops revalidate the array path** — push/remove/insert/
  move/swap now re-run field validation on the array's own path after the
  op, under the exact change-trigger gate `useField.setValue` applies
  (`shouldValidateOn` over mode/reValidateMode/submitCount/touched). This
  fixes a visible array-level error (`z.array().min(1)` after a failed
  submit) going stale: adding the row didn't clear the message, and
  removing below `.min` raised nothing until the next submit. Upgraders
  note: in `onChange` mode (or after the first submit) array ops now
  trigger a validation pass — including async refines — where 0.11 stayed
  silent; `onSubmit` forms remain silent before the first submit, exactly
  like typing in a field. The IMPERATIVE `form.arrayPush`/`arrayRemove`
  stay non-revalidating on purpose, matching the `form.setValue` vs
  `useField.setValue` layering.

### Added

- **`FieldArrayFormApi.validateField` (optional)** — the member the hook
  probes for the revalidation above. A `Form<TSchema>` always provides it;
  hand-rolled `FieldArrayFormApi` implementations without it keep working,
  their ops simply skip revalidation (documented in the API reference's
  implementing-these-interfaces notes).

### Fixed
- **`focusFirstError` / `focusField`: a hidden name-carrier no longer
  suppresses the `[id=path]` fallback.** Composite widgets like
  react-select render a hidden `<input name={path}>` for form posting next
  to a focusable control carrying `id={path}`; the hidden input claimed the
  path as "named" even though it can never take focus, so the id element
  was never tried. Whether a path counts as name-matched is now judged
  against focus-CANDIDATE controls only.
- **`focusFirstError` / `focusField` harden against control characters in
  paths** — the CSS-string escaping behind the `[id=path]` fallback now
  hex-escapes control characters (`\n`, DEL, ...), so a hostile or
  accidental newline in a path builds a valid selector that matches
  nothing instead of making `querySelectorAll` throw.

## formstand-cli 0.9.1 — 2026-07-29

### Fixed

- **Hoisted `${var}NumberProps` consts respect the identifier registry.** A
  schema field literally named like the derived const of a kit number
  binding (`price` + `priceNumberProps`) generated a duplicate `const`
  declaration — the file failed tsc — in single-file union bodies AND
  module-layout rows/tuple/union sections. Number bindings now reserve BOTH
  their own var and the derived `${var}NumberProps` name through the
  identifier-suffix machinery at allocation time, so the colliding field
  suffixes (`priceNumberProps2`) instead.
- **Array-level error lines announce in every kit**: the mui / chakra /
  mantine array errors (both the single-file emitters and the module
  layout's list shells) now carry `role="alert"`, matching plain, shadcn,
  and antd — a `z.array().min()` message is announced to assistive tech,
  not just painted.
- **Version-floor wording updated for the shipped release**: the emitted
  antd comment, its non-emitted twin, the inline `useNumberText` note, and
  the README now say "formstand >= 0.11.0" for the focus-helper `[id=path]`
  fallback (previously "formstand > 0.10.0", written before 0.11.0 had a
  number).

### Changed

- **HELP's `--ui` line is built from structure, not regex surgery**: the
  flag spelling derives from the new `UI_KITS` list plus `MUI_VERSIONS`
  (exported from `uiTarget.ts`, which `UI_CHOICES` also derives from), so a
  new kit or MUI major updates every listing at once. The rendered text is
  unchanged.
- Internal consolidation: the string/date adapter names at the module
  layout's import sites and the single-file Bound* component bodies now
  route through `kitScalarBinding` — one production feeds both the import
  and JSX spellings per kit — and `ModuleUi` derives from the exported
  `KitUi` union instead of restating the kit list.

## 0.11.0 — 2026-07-29

### Added

- **`useNumberInput` is exported** (along with its `NumberInputBinding`
  return type) — the text-preserving number binding behind `NumberField`.
  It was implemented and tested (via `NumberField`) all along, just never
  exported: local raw text while editing (partial entries like `-`, `1.`,
  `85000.` stay visible), keystrokes that parse pushed to the form via the
  shared `parseNumberText` rules, blur snapping the display to the
  canonical value, and an external form-value change while editing
  resetting the local text. Spread it onto an `<input type="text">` for
  custom number inputs and UI-kit adapters — a naive controlled
  `value={String(n)}` binding eats the `.` of `85000.50` and the `-` of
  `-5` as they are typed.

### Fixed

- **`focusFirstError` / `focusField` gain an `[id=path]` fallback** for
  paths that match NO named control: composite widgets that render no
  `name` anywhere — Ant Design's `Select`, notably, which has no
  form-posting input — were unreachable by the name walk even though they
  forward `id={path}` to their real focusable control. When a path has no
  name-matched control, the helpers now try the element whose `id` is
  exactly that path (EXACT match only — descendant semantics stay with the
  name walk, since an id names one element), with the same focusability
  filter, post-focus verification, and DOM-order merging as name matches.
  Paths with any named control never consult ids, so existing behavior is
  unchanged wherever a `name` exists.

## 0.10.0 — 2026-07-28

### Breaking

- **`validateFields` / `validateFieldsAsync` return discriminated results
  instead of booleans** (2026-07 self-review #1). `validateFields(paths)` now
  returns `{ kind: "valid" }`, `{ kind: "invalid", errors }` (the error map
  scoped to the requested paths), or `{ kind: "pending", promise }` on an
  async schema — mirroring `validateField`. The old `boolean |
  Promise<boolean>` union let a truthy in-flight `Promise` silently pass
  `if (form.validateFields(...))` gates the moment a schema gained an async
  refine. `validateFieldsAsync` resolves with the settled result instead of a
  boolean. Migrate `if (ok)` to `if (result.kind === "valid")`.
- **`FieldFormApi.validateField` must not throw the async-required signal**
  — `useField` no longer catches it and escalates to `validateFieldAsync`.
  The declared contract (return `{ kind: "pending", promise }`) has been the
  library's own behavior since the async-routing rework; custom
  implementations written against the old throwing style should return the
  pending result instead.

### Added

- **`pathDepth` option on `createForm`/`useForm`** — a type-level-only,
  per-form typed-path depth budget (in segments): `createForm(schema, {
  initialValues, pathDepth: 12 })` widens the `FieldPath` union so deeper
  paths bind with full inference, threading through every typed surface
  (`Form<TSchema, D>`, `useField`/`useFieldArray`/`useVariantField`, the
  flag/selector hooks, `createFormHooks`, `createFormContext<S, D>`, the
  bound components' `PathsOf`). The runtime ignores it entirely — path APIs
  always walked any depth — and D infers as a literal from the option.
  Motivated by one global store backing many forms, whose leaves sit past
  the default budget. Raising it is a deliberate TypeScript compile-cost
  trade: the union grows with every extra level, and every path-taking call
  in the editor pays for it. `D` must be a number literal; budgets up to 25
  are supported, and the option is CONSTRAINED to the exported `PathDepth`
  union (`0 | 1 | ... | 25`, exactly the decrement table's range) —
  `pathDepth: 26`, `pathDepth: -1`, a widened `number`-typed variable, and
  a UNION value (`cond ? 12 : 9`, which would infer an unusable
  `Form<S, 9 | 12>`) all fail to compile at the call site instead of
  silently misbehaving. The same `D extends PathDepth` constraint is
  enforced on EVERY generic surface carrying a depth parameter — `Form`
  itself, `createFormContext<S, D>`, `persistForm`, the hooks'
  explicit-`D` positions — so `Form<S, number>` and
  `createFormContext<S, 26>()` are compile errors too, not silently
  unbounded budgets.
  `FieldPath<T, D>` itself (the compat surface for direct users, still
  `D extends number`) NORMALIZES any unusable `D` before recursing: a
  widened `number` (an options object built separately), an out-of-range
  literal (26, -1 — outside the decrement table, where the decrement would
  silently no-op), and a finite union (`9 | 12`, or `PathDepth` itself —
  the decrement distributes over unions and would recurse to the union's
  max) all fall back to the default depth instead of silently building the
  enormous ~25-level union (an empirically verified hazard) or
  hard-erroring TS2615 on recursive value types. The default is now the exported
  `DefaultPathDepth` alias — one source of truth replacing the 22 scattered
  `= 9` literals across the typed surfaces. NOT breaking for existing
  code: `D` is appended LAST with a
  default on every generic surface (the hooks' typed overloads
  forward-reference it from the path parameter's constraint, and the
  selector overloads stay at one type parameter), so existing references —
  `Form<Schema>`, explicit instantiations like
  `useFieldArray<typeof schema, "tags">`, `createFormHooks<S, "name">` —
  keep compiling unchanged; type tests pin the arity, the option's
  rejection cases, the non-literal fallback, and both directions of
  `Form<S, 12>` / `Form<S, 9>` non-assignability.

### Changed

- **Default typed-path depth raised from 7 to 9 segments**
  (`FieldPath<T, D = 9>`). Real-world stores kept hitting the 7-segment cap
  (the CLI's nested-array output reaches 7 with just three array levels,
  and one more object wrapper fell off the union). Measured typecheck cost
  of the wider default across this repo (library + tests + examples) is
  noise-level. `Form<Schema>` references keep compiling unchanged — the new
  `D` parameter defaults to 9 everywhere.

### Fixed

- `resetField` on a path with no counterpart in `initialValues` (an appended
  array row) no longer writes an explicit `undefined` into the values tree —
  a hole that crashed row components and failed schema validation. The value
  is left unchanged (with a console warning), and error/touched state under
  the path still clears (2026-07 self-review #2).
- `useFieldArray` row ids stay glued to the right rows even when row values
  are `Object.is`-equal (`remove(0)` on two blank rows handed the survivor
  the removed row's id, resurrecting the wrong React subtree). The core now
  records every array op's exact new→old index mapping in an internal
  per-path op log, and id derivation replays that log — so the fix covers
  hook-issued ops, IMPERATIVE ops (`form.arrayRemove(...)`), and multiple
  ops per render batch alike. All hook instances on the same path share one
  id state, so sibling `useFieldArray` hooks can never disagree on row ids.
  Whole-array writes that bypass the ops (`setValue`, `restore`) still
  reconcile by value as before, and replay keeps its exact progress when a
  chain breaks mid-batch (an op followed by a `setValue` reconciles only the
  remaining hop); consecutive log records compose when the ring fills, so
  arbitrarily long op batches stay fully replayable. Exact replay applies to
  forms created by `createForm`/`useForm` — schema-less custom
  `FieldArrayFormApi` implementations reconcile by value (2026-07
  self-review #3, completed by the deferred store-side follow-up).
- `flattenIssues` no longer crashes on an issue path of `"__proto__"`
  (reachable via `ctx.addIssue` in a `superRefine`): the accumulator read now
  checks own keys instead of walking the prototype chain (2026-07
  self-review #4).
- `SelectField` renders its empty option whenever the bound `<select>`
  displays `""` (the condition now derives from `selectProps`' own value
  coercion, covering `undefined`, `null`, AND `""`) — an empty-string value
  no longer displays as the first real option while the form holds `""`.
  An options list that supplies its own `""`-valued entry wins: the
  implicit blank option is suppressed so the explicit labelled one shows.
- `setError`/server errors keyed at `"__proto__"` are no longer silently
  dropped from the merged `errors` map (`mergeErrorChannels` now checks own
  keys, the same hardening `flattenIssues` got).

### Performance

- Async-requiring scopes are latched: once a sync `validate` /
  `validateField` / `validateFields` pass discovers a scope needs async
  parsing, later calls skip the doomed sync parse and go straight to the
  async pass (previously every keystroke on an async schema paid a full sync
  parse that always threw) (2026-07 self-review #5). One nuance: after the
  latch, a value that fails an EARLIER sync check in the same scope also
  returns `pending` (settling via the promise) where it previously settled
  `invalid` synchronously — callers on async schemas must handle `pending`
  regardless, since valid values always produced it. Paths that address no
  slot (out-of-range indices) never consult the latch and still settle
  synchronously.

### Internals

- The five bound field components share one `FieldShell` (label + control +
  error line, with the checkbox's label-wrapping layout as a variant) and one
  exported `hasFieldError` predicate — the a11y wiring (`useId`, `-error` id,
  `aria-describedby`) now lives in a single place instead of five copies.
  `hasFieldError` is exported for custom UI-kit adapters.
- `FieldPathArg` is now actually used by the `useField` / `useFieldArray`
  overloads it describes (it was exported dead).

## formstand-cli 0.9.0 — 2026-07-29

### Added

- **Version-aware `--ui`: `mui@5` … `mui@9`** — `--ui mui` can now pin an
  `@mui/material` major: `mui@5`, `mui@6`, `mui@7`, `mui@9` (bare `mui`
  keeps meaning the latest supported major, 9, and its output is
  byte-identical to before). The config file's `ui` key accepts the same
  spellings. Scope: only React-19-capable majors — formstand peers
  `react: ^19`, so MUI 4 and older can never install alongside it — and MUI
  skipped major 8 entirely (7.x jumps to 9 on the registry), so `mui@8`
  and `mui@4` fail with explanations, as do `plain@N`/`shadcn@N` (those
  kits take no version). Internally the flag/config value parses to a
  structured `UiTarget` (`{ kit: "mui", version }` | `{ kit: "plain" }` |
  `{ kit: "shadcn" }`, exported with `parseUiTarget` / `MUI_VERSIONS` from
  `formstand-cli/codegen`), and ONE mui emitter serves every major through
  a small per-version config. The only prop-surface delta across the
  emitted component set (verified empirically against each major's .d.ts)
  is TextField's slot-props API: `mui@5` emits the legacy
  `InputProps: { inputMode }` / `InputLabelProps: { shrink: true }`, v6+
  emit `slotProps.{input,inputLabel}` (v9 removed the legacy spelling;
  v6–7 accept both and get the modern one). Custom `--template` modules
  compose with a versioned `--ui` exactly as they did with bare `mui`
  (a template still overrides the ui entirely, `--layout single` only).
- **`cli/matrix/`: the UI-kit version-matrix typecheck harness** — an isolated
  workspace (own `package.json` + lockfile; not part of the root or cli
  installs) with every supported `@mui/material` major installed side by
  side under npm aliases (`mui5` … `mui9`). `npm run matrix` (from `cli/`)
  generates a kitchen-sink form plus the nested-array stress form with
  `--ui mui@N` — both layouts, every section/column variant — and
  typechecks the output against each major's real type declarations
  (`@mui/material` path-mapped onto the alias, `formstand` onto the
  library source). A per-version literal-attribute probe restates the
  adapter's TextField props style outside a JSX spread (spreads bypass
  TypeScript's excess-property checks), so a wrong per-version config
  fails the matrix instead of compiling silently. Run it before releasing
  any UI-kit backend change; it is deliberately not part of `npm test`.
  (The chakra, mantine, and antd entries below each extend the harness
  with their kit's alias and job — it ends this cycle proving seven
  targets: four mui majors, chakra 3, mantine 9, antd 6.)
- **First-class `--ui chakra`: a Chakra UI v3 backend** — both layouts
  (single-file and `--layout module`), the full field-kind surface the mui
  backend covers (strings/numbers/dates/enums/booleans, nested objects,
  arrays with add/remove and recursive nested-row extraction, tuples,
  discriminated unions, TODO degradations), and every `--sections` /
  `--columns` variant. Emits the v3 compound-component API (verified
  against the installed 3.36 declarations, not v2's): `Field.Root` (with
  `invalid`) / `Field.Label` / `Field.ErrorText` for labels and errors,
  `Input` for text/number/date (native bindings — `inputMode="decimal"`,
  `type="date"`), `NativeSelect.Root` + `NativeSelect.Field` for enums (a
  real `<select>`, preferred over the Ark collection `Select` so the
  adapter speaks DOM change events), and `Switch.Root` /
  `Switch.HiddenInput` / `Switch.Control` / `Switch.Thumb` /
  `Switch.Label` for booleans (`checked` + `onCheckedChange` details
  callback, spread on the root where the state lives). Sections render
  `Stack`/`Heading` (flat), `Card.Root`/`Card.Body` (panel), or one
  `Accordion.Root` (`collapsible defaultValue={["section"]}`) per section
  (collapsible); columns use the same CSS-grid shape as the other kits via
  chakra style props. The generated file assumes the host app mounts
  `ChakraProvider` (same policy as the mui backend and its theme). The
  module layout gains a shared `adapter.ts` (`chakraTextInputProps` /
  `useChakraNumberInputProps` / `chakraDateInputProps` /
  `chakraSelectProps` / `chakraSwitchProps` + `fieldError`). chakra takes no version suffix —
  v3 is the only supported major (v2 and older lack the compound API and
  predate formstand's React 19 peer) — with `chakra@3` accepted as the
  explicit spelling and `chakra@1`/`chakra@2` failing with the scope
  rationale like `mui@0`–`mui@4`. The config file's `ui` key accepts the
  same spellings, and the matrix harness gained a `chakra3` alias
  (`npm:@chakra-ui/react@^3`) plus a chakra job — both schemas, both
  layouts, all section styles, and a literal-attribute probe for the
  Input/NativeSelect/Switch prop surfaces — so `npm run matrix` now proves
  five kit targets against their real .d.ts.
- **First-class `--ui mantine`: a Mantine v9 backend** — both layouts, the
  full field-kind surface the other kit backends cover (strings/numbers/
  dates/enums/booleans, nested objects, arrays with add/remove and
  recursive nested-row extraction, tuples, discriminated unions, TODO
  degradations), and every `--sections` / `--columns` variant. Mantine
  field components carry their own `label` + `error` props, so there is no
  Field wrapper: `TextInput` binds text/number/date natively
  (`inputMode="decimal"`, `type="date"`; Mantine's `NumberInput` widget is
  deliberately NOT used — its `onChange` takes `(value: number | string)`,
  not a DOM event, so it can't share formstand's input-shaped adapters),
  `NativeSelect` binds enums as a real `<select>` with `<option>` children
  (same native-first choice as the chakra backend), and `Switch` binds
  booleans through plain DOM `checked`/`onChange` (a `ChangeEvent`, unlike
  chakra's details callback). Error text rides inside the adapter builders
  (`error: fieldError(field)`), so leaves are one-liners like the mui
  backend's. Sections render `Stack`/`Title` (flat), `Card withBorder` +
  `SimpleGrid` (panel), or `Accordion`/`Accordion.Item`/`Control`/`Panel`
  (collapsible, `defaultValue="section"` + `variant="contained"`); columns
  use `SimpleGrid cols={N}`. The generated file assumes the host app
  mounts `MantineProvider` (same policy as the mui/chakra providers). The
  module layout gains a shared `adapter.ts` (`mantineTextInputProps` /
  `useMantineNumberInputProps` / `mantineDateInputProps` /
  `mantineSelectProps` / `mantineSwitchProps` + `fieldError`). mantine
  takes no version suffix — v9 (the current major) is the only supported
  target, with `mantine@9` accepted as the explicit spelling. The scope is
  empirical: 9.x peers `react ^19.2` while 7.17+/8.x peer `^18 || ^19`
  (7.0 was ^18-only, ≤6 predate the v7 emotion→CSS-modules rewrite), and
  the emitted component surface typechecks IDENTICALLY against 7.17/8.3/9.5
  except the `bdrs` style prop (absent in 7) — so `mantine@0`–`6` fail
  with the React-19/styling-rewrite rationale and `mantine@7`/`@8` fail
  with a precise verified-against-v9-only message instead of a false
  incompatibility claim. The config file's `ui` key accepts the same
  spellings, and the matrix harness gained a `mantine9` alias
  (`npm:@mantine/core@^9.5`, plus its `@mantine/hooks` peer) and a
  mantine job — both schemas, both layouts, all section styles, and a
  literal-attribute probe for the TextInput/NativeSelect/Switch spread
  surfaces — so `npm run matrix` now proves six kit targets against their
  real .d.ts.
- **First-class `--ui antd`: an Ant Design v6 backend** — both layouts, the
  full field-kind surface the other kit backends cover (strings/numbers/
  dates/enums/booleans, nested objects, arrays with add/remove and
  recursive nested-row extraction, tuples, discriminated unions, TODO
  degradations), and every `--sections` / `--columns` variant. The one
  hard rule: antd's own `Form`/`Form.Item` (name-based bindings, its own
  state store) is NEVER emitted — formstand owns the form state, so the
  generated code binds antd's input components as plain controlled
  components. The bindings, decided empirically against the installed
  6.5 declarations: `Input` binds text/number/date natively (it extends
  the DOM input props — `inputMode="decimal"`, `type="date"`; antd's
  `InputNumber` is rejected on evidence, its `onChange` is
  `(value: number | null)`, not an event, and the dayjs-value-based
  `DatePicker` is not used — the CLI pulls no date library); enums bind
  antd's `Select`, the backend's ONE value-shaped adapter — antd has no
  native-`<select>` component anywhere, so `onChange` receives the
  selected value directly, `value ?? null` keeps the placeholder visible,
  and there is no `name` (antd's Select renders no form-posting input);
  booleans bind `Checkbox` (its `onChange` is antd's DOM-ish
  `CheckboxChangeEvent` with `e.target.checked`, and it has a real
  `onBlur`) — NOT `Switch`, which has no `onBlur` prop at all and a
  value-shaped `(checked, event)` callback (both rejections verified as
  failing compiles against the real .d.ts). With no `Form.Item` there is
  no built-in error slot: every non-boolean control paints
  `status="error"` (`fieldStatus`) and renders an explicit
  `Typography.Text type="danger" role="alert"` error line, with a plain
  `<label htmlFor>`/`id` pair. Sections render `Flex`/`Typography.Title`
  (flat), `Card variant="outlined"` (panel), or `Collapse` via the items
  API (collapsible — children-panels are deprecated in antd 5+); columns
  use the shared inline-style CSS grid. No provider is required
  (`ConfigProvider` is optional theming). The module layout gains a shared
  `adapter.tsx` (JSX for its `FieldError` line, like shadcn's):
  `antdTextInputProps` / `useAntdNumberInputProps` /
  `antdDateInputProps` / `antdSelectProps` / `antdCheckboxProps` +
  `fieldError` / `fieldStatus` / `FieldError`. antd takes no version suffix — v6 (the current major) is
  the only supported target, with `antd@6` accepted as the explicit
  spelling. The scope is empirical: antd 6.x peers `react >=18` (React 19
  natively in range), while antd 5 nominally peers `react >=16.9` but
  needs the `@ant-design/v5-patch-for-react-19` import in the HOST app on
  React 19 — so `antd@5` fails with a precise
  verified-against-v6-only message (naming the patch, no false
  incompatibility claim) and `antd@0`–`4` fail with the missing-surface
  rationale (no `Flex`, no Collapse items API, no `status` props; 4 and
  older predate the v5 CSS-in-JS rewrite). The config file's `ui` key
  accepts the same spellings, and the matrix harness gained an `antd6`
  alias (`npm:antd@^6.5`) and an antd job — both schemas, both layouts,
  all section styles, and a literal-attribute probe for the
  Input/Select/Checkbox spread surfaces, restating the value-shaped
  Select `onChange` with its explicit parameter type — so
  `npm run matrix` now proves seven kit targets against their real .d.ts.
- **Playground: the new kit backends as living demos** — three new
  Generated tabs (**Gen: Chakra UI**, **Gen: Mantine**, **Gen: Ant
  Design**) render the SAME Onboarding schema the mui module tab uses,
  generated single-file with `--ui chakra` / `--ui mantine` / `--ui antd`
  and the same `--sections panel --columns 2` chrome — a direct kit
  comparison across the four tabs, with one deliberate second axis: the
  mui tab is `--layout module` (the module-layout showcase) while these
  three are single-file. Committed
  untouched and drift-checked by CI like the other generated demos
  (`scripts/generate-cli-demos.mjs`), rendered behind scoped provider
  bridges that follow the playground's light/dark switch (ChakraProvider +
  a mode class, MantineProvider `forceColorScheme`, antd `ConfigProvider`
  algorithm — antd needs no provider to function), and smoke-tested in
  the root suite (mount, label association, array add/remove per kit).

### Fixed

- **Kit number adapters no longer corrupt typed numbers.** The mui, chakra,
  mantine, and antd backends bound numbers as a controlled text input
  (`inputMode="decimal"`) whose onChange immediately reparsed and
  re-rendered the canonical string — so typing `85000.50` yielded
  `8500050` (the `.` eaten as `85000.` reparsed to `85000`), `-5` yielded
  `5`, and `0.050` yielded `50` (jsdom-verified). All four now emit an
  inline `useNumberText` hook replicating formstand's own `useNumberInput`
  semantics exactly (local raw text while editing, valid keystrokes pushed,
  partial entries kept, blur snap, external-change reset) — emitted inline
  rather than imported so generated output keeps its formstand >= 0.3.0
  floor — and their number adapters became use-prefixed HOOKS
  (`useMuiNumberFieldProps` / `useChakraNumberInputProps` /
  `useMantineNumberInputProps` / `useAntdNumberInputProps`) composing kit
  chrome over it, in both layouts. Union variant blocks are conditional
  JSX, so number bindings there hoist
  `const ${var}NumberProps = use...(${var})` next to the field hooks and
  spread the const (React's rules of hooks). plain and shadcn were never
  affected (stateless `type="number"` bindings).
- **Single-file array sections render the array-level error.** All six
  single-file backends dropped `useFieldArray`'s `.error`, so a
  `z.array().min(1, "add at least one contact")` message was invisible on
  submit; the module layout already rendered it per kit. Each backend now
  emits the same error line its module-layout list shell uses (plain and
  shadcn `<p role="alert">`, mui `Typography color="error"`, chakra
  `Text color="red.500"`, mantine `Text c="red"`, antd
  `Typography.Text role="alert" type="danger"`), between the rows and the
  Add button.
- **Version-matrix hardening.** (1) The stale-install gate now derives its
  required-alias list from the job list itself and fails loudly naming
  what's missing — it previously checked only 4 of the 7 aliases, so a
  missing `mui6`/`mui7`/`mui9` silently typechecked against the repo
  root's @mui/material copy. (2) Every kit gained a module-layout PANEL
  job (`KitchenSinkPanel`, panel@2col): module-panel emitters were
  previously typechecked nowhere (a deliberate typo in that arm shipped
  green), so the matrix now genuinely covers all three section styles in
  both layouts. (3) The matrix compiles under `exactOptionalPropertyTypes`
  in addition to `strict` — the strictest consumer configuration — after
  fixing the stale antd probe lines, which restated `status={undefined}`,
  a shape the adapter no longer emits (it emits `""`, a member of antd's
  `InputStatus`). (4) The four ~60-line per-kit generator copies collapsed
  into one parameterized `generateKit` with the jobs as data.
- **Docs corrections**: the module layout works with all six uis (the
  README said three) and the adapter split is named (`adapter.ts` for
  mui/chakra/mantine, `adapter.tsx` for shadcn/antd); the
  formstand >= 0.3.0 requirement explicitly covers mantine and antd (they
  import the same surface); and the playground/README wording about the
  four "CLI output" tabs now acknowledges both axes — the mui tab is
  `--layout module` (doubling as the module-layout showcase) while the
  three kit tabs are single-file, so `--ui` is not the only variable.
- **antd `fieldStatus` returns `""` — antd's own no-status value — instead
  of `undefined`** when a field has no error. Spreading
  `status: "error" | undefined` onto antd's `status?: InputStatus` props
  fails to compile in host apps built with `exactOptionalPropertyTypes`
  (which rejects explicit `undefined` for optional properties); `""` sits
  in antd's `InputStatus` union precisely for "no status". Caught by
  wiring the playground demo — the examples package compiles with
  `exactOptionalPropertyTypes` on.

## formstand-cli 0.8.0 — 2026-07-28

### Changed

- **The typed-path budget follows the library default, now 9 segments**
  (`FORMSTAND_PATH_DEPTH` 7 → 9, tracking `FieldPath<T, D = 9>` in
  src/core/fieldPath.ts). Bindings whose full path is 8 or 9 segments —
  degraded to TODOs by the budget fix below — bind real controls again;
  10+-segment paths keep the TODO + stderr warning. In-budget output is
  byte-identical (the three-level nested-array snapshot is unchanged). The
  library's new per-form `pathDepth` option can widen a form past 9; a
  future `--path-depth` flag would pair with it (not implemented — bind
  those paths by hand for now).
- **The default walker nesting budget is now DERIVED from the path budget**
  (`DEFAULT_MAX_DEPTH = FORMSTAND_PATH_DEPTH + 2` = 11, up from the
  standalone 10; the constant moved to a shared `depth` module both walkers
  and emitters import). The walker must reach one level PAST the path
  budget so a leaf of up to 10 segments (path budget + 1) at default flags
  degrades via the PATH budget — a real, correctly typed subtree with a
  depth TODO — rather than via walker truncation, whose wrong-kind string
  fallback poisoned `initialValues` and failed the consumer's typecheck (a
  nullable number at level 10 blanked to `""` instead of `null`). Leaves
  DEEPER than that (11+ segments at default flags) still truncate to the
  string-kind stand-in; the generated file now always compiles anyway (the
  truncated leaf forces the `as unknown as` initialValues cast) and each
  truncated path gets its own stderr warning — see Fixed below. The
  DeepBoundaryForm playground demo no longer needs its `--max-depth 11`
  override, and its regenerated output is byte-identical. `--max-depth`
  remains as an override and the recursion backstop.
- **One boundary predicate for every depth decision.** The ~38 hand-written
  `>`/`>=` comparisons against `FORMSTAND_PATH_DEPTH` across the
  single-file and module emitters are replaced by a single exported
  `overDepthBudget(spec, segments)` — spec-aware (it picks the
  at-the-budget vs needs-headroom boundary from the spec's kind) and used
  at every depth decision in both layouts and the CLI warnings, so they
  can no longer drift on where degradation starts. (A second predicate for
  spec-less row paths, `pastRowBudget`, briefly existed but had no call
  sites and disagreed with `overDepthBudget`'s boundary — it has been
  deleted.) `depthTodoLine` is likewise the one production of the TODO
  comment shared by both emitters.

### Fixed

- **Emitted bindings now respect formstand's typed `FieldPath` budget**
  (7 segments when this fix landed; now 9 — see Changed above) (found by
  dogfooding: the DeepBoundaryForm playground demo). The
  walkers happily emitted 9-segment paths (`l1.l2....l8.leaf`) that fail
  typecheck in every consumer (TS2820, `FieldPath<T, D = 7>` in
  `src/core/fieldPath.ts`). The emitters now count segments of the FULL bound
  path — dots split, a template hole (`${index}`, `${p0}`) one segment each,
  so an array level spends TWO — and a binding that would exceed the budget
  degrades exactly like other unsupported shapes: compiling output with a
  `{/* TODO: path ... exceeds formstand's typed FieldPath depth (7); bind by
  hand */}` comment plus a stderr warning per degraded path. Container
  recursion stops at the boundary (an object whose own path is at 7 segments
  can only produce over-budget children), the subtree is still materialized
  in the zod schema and `initialValues`, and paths exactly AT the limit —
  including 7-segment nested-array templates like
  `` `teams.${p0}.members.${p1}.phones.${index}` `` — keep binding
  byte-identically to before. Covers both layouts, all three UIs, and
  recursive nested-array row extraction; this is deliberately NOT a walker
  depth clamp (walk-depth is the wrong proxy for segments — a coarse cap
  would have broken the working 3-level nested-array output).
  Follow-up alignment: an at-budget array whose ITEM is non-scalar (an
  array-of-arrays, or array rows holding a tuple/union) now emits the DEPTH
  todo at the row site instead of the generic extract-a-row advice — which
  was unachievable there, since the row path itself is past the budget —
  and `overBudgetFieldPaths` (the stderr warning list) mirrors the emitted
  TODOs exactly, one entry per TODO site, per-FIELD for an array's object
  rows (the emitters degrade those field by field). The mirror is
  LAYOUT-AWARE (see Fixed below): the walk takes the emitting layout's
  degradation frontier, since the two layouts stop descending at different
  places.
- **`.default()` / `.prefault()` values now land in the generated
  `initialValues`** instead of being ignored (`defaultedNumber: z.number()
  .default(42)` emitted `undefined`, contradicting the README). `fromZod`
  captures the value off the zod def into a new optional `defaultValue` on
  the IR's `SharedSpecProps`, and `emitInitialValues` seeds the field with
  it whenever it is a JSON-serializable primitive matching the field kind
  (string / finite number / boolean / declared enum option). Dates and
  object/array defaults keep the blank behavior. A seeded default satisfies
  `z.input`, so it also counts toward the
  checked-annotation-instead-of-cast decision. Type mode is unchanged — TS
  types can't carry runtime defaults, so `fromType` never sets
  `defaultValue`. The README now states the real rule.
  Capture hardening on review: zod v4's `def.defaultValue` is a GETTER that
  already resolves the user's factory, so the walk only READS it — a
  function-valued result (an older shape storing the factory itself, or a
  factory returning a function) is treated as not capturable rather than
  invoked, which previously executed arbitrary user code at generation
  time (a fixture spy proves the resolved function is never called). The
  getter is read TWICE and the value captured only when both reads
  `Object.is`-agree on a JSON primitive, so a non-deterministic factory
  (`Date.now`, `randomUUID`) can never bake a run-dependent literal into
  byte-deterministic output. And a default is NEVER seeded into a
  todo-fallback spec (`z.custom<T>().default(...)` walks as a string
  stand-in whose kind lies about `T`): seeding there broke the generated
  file's checked `initialValues` annotation — the field keeps its blank
  behavior instead.
- **Walker truncation can no longer ship a non-compiling file, and is never
  silent.** A leaf past the walker nesting budget (11+ segments at default
  flags) degrades to a string-kind stand-in BEFORE its wrappers unwrap, so
  its kind and flags can be wrong (`z.number().nullable()` at 11 segments
  blanked to `""` in a `number | null` slot) — and the checked
  `initialValues` annotation shipped that as a compile error in the
  consumer's tsc. `blankNeedsCast` now treats a REQUIRED todo-bearing leaf
  (truncated specs are always required-flagged; a required `z.custom`
  fallback hits the same rule) as not input-satisfying, forcing the
  `as unknown as` cast so the generated file always compiles — in both
  layouts, which share the one predicate. Optional/nullable fallbacks keep
  the checked annotation (their `undefined`/`null` blanks genuinely satisfy
  `z.input` — those flags only exist when real wrappers unwrapped). And the
  truncation is mirrored on stderr: the walkers stamp a recognizable marker
  todo (`NESTING_LIMIT_TODO`), `truncatedFieldPaths` collects the truncated
  paths, and the CLI prints
  `warning: path "…" exceeds the walker nesting budget (11); field degraded
  to a placeholder — raise --max-depth or bind by hand` per path.
- **Depth warnings no longer promise TODOs the chosen layout never emits.**
  `overBudgetFieldPaths` walked one fixed shape while the two layouts stop
  descending at different frontiers: the single-file layout does not descend
  into array-of-array items (generic extract-a-row TODO, no depth TODO
  inside), and the module layout does not recurse into OBJECT fields of an
  array row (generic bind-by-hand TODO) — so for those shapes the stderr
  warnings claimed depth TODOs that weren't in the file (always
  over-promising, never under-reporting). The walk now takes the emitting
  layout's `DepthWarningFrontier` (`depthWarningFrontier("single" |
  "module")`; the single-file frontier is the default, preserving existing
  programmatic behavior), and `warnDegradedBindings` passes the CLI's
  `--layout`. Tests pin warnings-per-TODO equality for both divergent
  shapes in both layouts.
- **Refused `.default()` captures now warn instead of degrading silently.**
  Every mode that leaves a declared default unseeded is mirrored on stderr:
  the capture guard's refusals (function-valued resolved default,
  non-deterministic two-read disagreement, throwing getter) are recorded on
  the IR as `droppedDefault`, and emit-time refusals (todo-fallback specs,
  kind-mismatched or non-finite values, undeclared enum options, dates,
  container defaults) are detected off the captured `defaultValue` — the
  CLI prints `warning: field "…" has a .default() the CLI could not capture
  (non-primitive, non-deterministic, or degraded field); it starts blank —
  seed it by hand`, one per field. Fields with no default never warn.

## formstand-cli 0.7.0 — 2026-07-12

### Added

- **Tuple support** (`z.tuple([...])` and `[A, B]` in type mode). Tuples were
  degrading to a single string field with a TODO; they now generate fixed
  positional controls, each bound at a static numeric-index path (`coord.0`,
  `coord.1`), in both the single-file and module layouts and all three UIs.
  Scalar elements render a real control; a non-scalar element (object / array /
  union / nested tuple) or a variadic rest degrades to a TODO at just that
  position, so the fixed scalar positions still generate. Generated output is
  typechecked against the real library across all backends.
- **Recursive nested-array extraction in both layouts.** An array nested
  inside an array row used to generate one level (module) or a TODO
  (single-file). It now recurses to arbitrary depth (bounded by `--max-depth`)
  in **both** layouts: `teams[] › members[] › phones[]` generates a full
  component tree, threading each enclosing row's index down as a `p0`, `p1`, …
  prop. In `--layout module` each level is a `Row`/`Rows` pair; in single-file
  each is a child `{Stem}Rows` component with a typed `form` prop, emitted
  above the main component. Array-of-arrays sections extract an inner row
  component too (module). A non-array shape inside a row (nested object /
  union / tuple) still degrades to a TODO. Every generated tree is typechecked
  against the real library across all three UIs.
- `--max-depth <n>` flag (and a `maxDepth` argument on `fromZod` / `fromType`)
  for the schema/type nesting budget — the number of levels the walkers
  descend before a level degrades to a string + TODO. The default rose from 6
  to **10**, so deeper schemas generate fully. Recursion is still caught
  directly by a seen-set (a self-referential schema → TODO), with the depth
  budget as the backstop for getter-minted schemas; the IR is always finite.

### Fixed

- An array whose item is itself non-scalar (an array-of-arrays, or an array of
  tuples/unions) no longer emits an empty `{/* unreachable */}` row in the
  single-file layout — it now emits a clear TODO to extract a row component,
  matching the documented nested-array behavior.

### Docs & examples (no package changes)

- Corrected the CLI README / code-generation guide, which claimed several
  already-resolved limitations: `date` fields have emitted real `DateField` /
  date-input bindings since 0.9 (not a text-input TODO), and the module layout
  extracts one real nested-array row level (not a blanket TODO).
- Schema builder: **paste a zod schema**. An **Import code…** modal takes a
  TypeScript type _or_ a `z.object(...)` schema — by paste or by picking a
  `.ts` file — and generates the form from it. The zod source is evaluated in
  the browser against the bundled zod (the REPL trust model: your own code, in
  your own tab, nothing fetched or sent) and walked by the real `fromZod`, so
  it shares the paste-a-type mode's exact IR → emitters path. Switching the
  dialect swaps in a worked sample while the field is untouched.

## formstand-cli 0.6.2 — 2026-07-10

### Added

- Browser-safe programmatic API via the new `formstand-cli/codegen` subpath.
  Everything downstream of the IR — `fromZod`, every emitter
  (`emitPlainForm` / `emitMuiForm` / `emitShadcnForm` / `emitTemplateForm` /
  `emitModuleForm`, `emitZodSchema` / `emitInitialValues`), `joinModuleFiles`,
  `defineTemplate`, `labelFromName` and the casing helpers — is a pure string
  builder with no `fs`/`path` and no TypeScript compiler, so it bundles for the
  browser (the docs Schema-builder generates forms client-side through it). The
  main `formstand-cli` entry still re-exports all of it and adds the
  Node-oriented `fromType` / `defineConfig`.

## formstand-cli 0.6.1 — 2026-07-10

### Added

- Custom templates (`--template <file>` or `template:` in the config): a
  `defineTemplate({ name, imports, leaf })` module overrides the per-kind
  field rendering for a UI kit formstand doesn't ship (Mantine, Chakra,
  in-house), inheriting the generated form's scaffold — sections, arrays,
  discriminated unions, submit. Each leaf renderer gets a context of
  JS-expression strings (`bind`, `field`, `label`, `options`), and the same
  renderer works both in the generated wrapper component and inside union
  variant blocks. Unlisted kinds fall back to plain. `--layout single`
  only for now; overrides `--ui`.


## 0.9.0 — 2026-07-10

### Fixed

- `validateFields` no longer fabricates a "required" error for a field
  whose required ancestor is `undefined` (the field-scoped fast path parsed
  the leaf against undefined where the full-form parse keys the error at the
  ancestor) — sync and async agreed again. `slotAtPath` now checks the
  container at each step.
- `useVariantField` keeps its type guard for **optional/nullable**
  discriminated unions (a missing `NonNullable` let the nullish member
  collapse `keyof` to `never` and leak every key, including the
  discriminant).
- `devtools` is active only in non-production builds
  (`NODE_ENV !== "production"`), so opting in during development never
  streams a shipped form's state to an end user with the extension.
- `parseDateText` accepts calendar years under 100 (the Date constructor
  maps 0–99 to 1900–1999; the literal year is forced back on).
- `DateField` / `dateInputProps` preserve the existing value's time-of-day,
  so re-picking the same day on a timestamped value is no longer spuriously
  dirty (and changing the day keeps the time).
- `parsePath`'s cached segment array is frozen — it is shared across callers
  now, so external mutation throws instead of corrupting the cache.
- `useVariantField` docs the write-gating contract (gate variant-field
  writes on the discriminant, like rendering).

### Added

- `useVariantField(form, unionPath, field)`: typed access to the
  variant-specific fields of a `z.discriminatedUnion` — the ones
  `FieldPath` omits because they exist in only some union members (the
  discriminant stays a common key, bound with plain `useField`). Typed as
  the field's value across the variants that declare it, widened with
  `| undefined`; a non-variant field or the discriminant itself is a
  compile error. `createFormHooks` gains a bound `use{Name}VariantField`.
- `persistForm(form, { key })`: the autosave recipe as a first-class
  helper — debounced JSON drafts to any `{ getItem, setItem, removeItem }`
  storage, draft auto-apply on start (`adopt` rebases clean, `restore`
  loads dirty, `manual` waits for you), `clear()` that also cancels
  pending writes, and guarded storage access throughout.
- Redux DevTools: `createForm(schema, { devtools: "checkout" })` connects
  the form's store to the extension via zustand's middleware — every write
  named, inspectable, and time-travelable. Off by default and inert
  without the extension.
- Hot-path performance (the 2026-07 review's efficiency findings, no API
  changes): `parsePath` is memoized (every field subscription re-parsed
  its path per store notification); `validateFields` parses just the
  requested subschemas when they're extractable — cross-field rules still
  force the full parse, because extraction bails on refined levels — so a
  wizard step stops paying for the whole schema per click; `diff()`/
  `dirtyFields()` deep-compare each node once instead of once per ancestor
  level; `focusFirstError` runs its focusability DOM walks only on
  name-matched candidates instead of every named control in the document.
- Dates are a first-class field kind: `DateField` (an `<input type="date">`
  bound to Date-typed paths) joins the shipped components, with
  `dateInputProps` / `dateToInputText` / `parseDateText` exported for
  custom markup and UI-kit adapters. Local calendar-date semantics
  throughout (never `toISOString()` — June 1 stays June 1 west of UTC),
  the `emptyValue` round-trip on clear, and rollover rejection
  (`2026-02-31` is invalid, not March 3).

### CI (no package changes)

- Dependabot triage: esbuild pinned to the patched 0.28.1 line via npm
  overrides in the root and cli (dev-server advisories), scoped to spare
  vitepress 1.x's nested vite-5 toolchain (esbuild 0.28 can't downlevel to
  vite 5's browser targets). The remaining vitepress-nested alerts are
  dismissed as tolerable risk — local docs dev/build only — with the
  VitePress 2 migration tracked on the roadmap as the real fix.
- Workflows declare least-privilege GITHUB_TOKEN permissions (CodeQL:
  actions/missing-workflow-permissions).

### Docs & examples (no package changes)

- The Schema builder gains a **Paste a TypeScript type** mode: paste an
  interface or type alias and the same in-browser emitters generate the
  form — no TypeScript compiler in the bundle, a focused ~250-line parser
  covers the CLI's type-mode subset (string/number/boolean/Date, arrays,
  nested objects, string-literal unions, optional/nullable) and degrades
  the rest to a text field with a TODO. Both input modes share one emit
  path.
- ROADMAP.md: a living plan for the library and the CLI — the 0.9/cli-0.6
  cycle (dates as a first-class field kind, hot-path performance,
  DevTools, CLI config + watch), the next tier, the parking lot, and the
  review's deferred cleanup items.
- The theme is one preference across the docs site and the playground:
  the playground stores its light/dark choice under VitePress's own
  localStorage key (same origin), so flipping either surface's toggle
  follows you to the other.
- The demo body caps at a readable 760px measure; legitimately wide demos
  (Perf's grid, the Schema builder, the Invoice table) opt out via an
  explicit WIDE_DEMOS set.
- The demo card gets a real header: group eyebrow, title, a one-line
  description of what each demo shows (exhaustive over the tab keys, like
  the group map), and the View state / View code toggles plus a copy-link
  button as a right-aligned action cluster — shell chrome separated from
  demo content by a hairline. The nav groups show demo counts, and the
  mobile bottom sheet gains its own Close button (the header toggles sit
  behind it).

- Mobile playground shell: a top app bar (menu / title / controls), the
  demo list as an off-canvas drawer that closes on pick, and the View
  state / View code panel as a bottom sheet — all CSS-driven, desktop
  layout unchanged.
- Light theme: a toggle in the app bar (and sidebar on desktop), defaulting
  to the OS preference and persisted per browser. One variable palette in
  styles.css drives the shell; the MUI bridge and the shadcn scope follow
  the same html[data-theme] switch. Terminal/code surfaces deliberately
  stay dark in both themes.
- The GitHub link in the shell shows the repo's star count (best-effort,
  cached per session, skipped under tests).

## formstand-cli 0.6.0 — 2026-07-10

- Discriminated unions (`z.discriminatedUnion`) at a field position: the
  generator emits a discriminant select plus per-variant conditional
  blocks, binding variant fields through the library's `useVariantField`
  (single-file) or bound `use{Name}VariantField` (module layout) — fully
  typed, no casts. All six emit paths (plain/mui/shadcn × single-file/
  module) typecheck against the real helper. Initial values pick the
  first variant; the schema round-trips. Nested-in-section unions,
  unions in array rows, and non-scalar variant fields keep a TODO.
- Nested-array row extraction (`--layout module`): an array inside a
  section object, or an array inside an array row, now generates its own
  Row/Rows component pair with a bound `useFieldArray` on the template
  path (two numeric holes for arrays-in-rows,
  `contacts.${parentIndex}.phones.${index}.number`) instead of a TODO
  comment. One extraction level per array — deeper nesting keeps a TODO.
- `formstand.config.ts` (also `.mts`/`.js`/`.mjs`, or `--config <file>`):
  project defaults for `ui`/`layout`/`sections`/`columns`, written with the
  typed `defineConfig` export. Precedence is flags > config > built-ins,
  and config typos fail as loudly as flag typos.
- `--watch`: regenerate whenever the input file changes (requires
  `--out`; reruns overwrite their own output). Watches the parent
  directory so editors that save via rename don't kill the watcher.
- A kind × optional × nullable matrix test pins `emitInitialValues` and
  `blankNeedsCast` agreement in both directions: the no-cast combos must
  typecheck with the checked annotation, and every cast combo is proven
  to genuinely need it.
- Date fields emit real bindings instead of a text input with a cast and
  a TODO: `DateField` (plain), `muiDateFieldProps` (MUI `type="date"`
  TextField with a floated label), `shadcnDateInputProps` (shadcn Input).
  `DATE_CAST` and the per-backend date TODOs are gone from generated
  output — forms with dates submit successfully out of the box. Requires
  formstand ≥ 0.9 for date fields.

## 0.8.0 — 2026-07-10

#### Fixed (2026-07 full-repo review)

- `valuesEqual` compared only the first object's keys, so two objects with
  equal key counts but different key sets (one holding `undefined`) read as
  equal — dirty flags, `diff()`, and server-error release could all treat a
  real change as clean. Key sets must now match (`Object.hasOwn`), and the
  compare is symmetric.
- `setAtPath` no longer spreads a `Date`/`Map`/`Set`/class instance at an
  intermediate path into a plain object (silently destroying it); the write
  is refused with a console warning, like other unwritable shapes.
- Path reads return own properties only: `getAtPath(values,
  "lookup.constructor")` on a `z.record` is `undefined` instead of leaking
  `Object.prototype` members as field values.
- A throwing `onInvalid` handler now resolves `submit()` with
  `{ kind: "error" }` like a throwing `onValid`, instead of rejecting out of
  a DOM event handler.
- `restore()` no longer resurrects a snapshotted `isSubmitting` — the flag
  reflects live submit passes, so a mid-submit snapshot restored later can't
  disable submit buttons forever (same rule the validation flags already
  followed).
- `SelectField` on a nullable field keeps its empty option visible and
  selectable after a choice, so the field can be cleared back to `null`
  through the UI (the `emptyValue` round-trip `selectProps` always
  supported). Non-nullable fields keep the disabled placeholder.
- `useFieldArray` no longer hands a removed row's id to a row appended in
  the same update (React treated it as a reorder and resurrected the dead
  row's DOM state); the same-index fallback still keeps an edited row's id.
- `useForm` now also warns when the CONTENT of `initialValues` changes after
  mount (the async-fetch pattern with a module-hoisted schema — previously
  silently ignored with no warning at all). Inline literals with identical
  content stay silent.
- Docs: `field-arrays.md` claimed array ops re-key `isValidating`; they
  deliberately drop in-flight flags (the pass that set them is stale) — the
  guide now says so. `components.md` documents the `checkboxProps`
  unchecked-writes-`false` tradeoff for nullable booleans.

### Docs & examples (no package changes)

- The docs nav gains a "Built on" menu and the footer links to
  [zod](https://zod.dev) and [zustand](https://zustand.docs.pmnd.rs).

- A "Schema builder" tab: formstand-gen running in the browser. A formstand
  form describes a schema (fields, sections, arrays, enum options — with
  duplicate-name and enum-needs-options cross-field validation), its values
  map straight onto the CLI's IR, and the REAL emitters (imported from
  cli/src — pure string builders, no Node APIs) regenerate the output files
  on every keystroke, shown in a file tree with copy-file / copy-all. All
  the CLI axes are selects: --ui, --layout, --sections, --columns.
- The Schema builder's "Copy all files" is now "Download .zip" — a
  dependency-free STORE-only zip writer (~50 lines, in the demo's own
  source) bundles the generated files under a folder named for the
  component, exactly the tree `--out` would have written.
- Every demo has a direct link: hash routes like
  `examples/#/schema-builder` (kebab-cased tab keys), synced both ways so
  back/forward and hand-edited URLs work. Hash routing because GitHub Pages
  is static hosting.
- The CLI command builder gains Sections and Field columns selects, and the
  Generated Onboarding tab now showcases `--sections panel --columns 2`
  (still CI-verified as the CLI's untouched output).

- A "CLI command builder" tab: a formstand form (cross-field superRefine,
  conditional fields) whose live-updating formstand-gen command line is
  useFormSelector-derived state, with a copy button.
- A "Generated" playground group whose Onboarding tab is formstand-gen's
  untouched `--layout module --ui mui` output for the Onboarding schema —
  CI regenerates it and fails on drift, so the demo is provably what the
  current CLI emits (scripts/generate-cli-demos.mjs).

- MUI and shadcn variants of the Onboarding feature module (31 demos now):
  same shared schema, option lists, and blank draft as the plain module
  (re-exported, so the three can't drift), each with its own form instance
  and pre-wired hooks — MUI sections are Accordions with dirty/valid chips,
  shadcn sections are collapsible with badges. The CLI generates the same
  architecture from the same schema (`--layout module --ui mui|shadcn`).
- The sidebar demo list is a tree view (x-tree-view): brass group folders,
  form-check leaf icons, brass selection.

- The playground gets a real app layout: grouped demo navigation in a
  sidebar (Core / Patterns / Material UI / shadcn/ui — the group map is
  exhaustive over the tab keys, so an unassigned demo is a compile error),
  a sticky scrollable sidebar from tablet width up, and responsive tiers
  through HD to 4K; on mobile the nav becomes wrapping chips above the
  content. `/guide/` on the docs site now lands on a guide index instead
  of a 404.
- Fixed: clicking a checkbox's label made the field and everything below
  it jump down for a frame and snap back (Chrome's label-forwarded
  activation briefly rendered the checkbox as a padded text-input box —
  reproduced and verified fixed in real Chromium via Playwright). The
  playground's text-input chrome now excludes checkboxes, which also gain
  a brass accent-color and a focus-visible ring.
- View state / View code move to a panel on the demo's right (stacked
  below on narrow screens), toggled by the same two buttons; multi-file
  demos (Onboarding) get a file-tree navigator (@mui/x-tree-view with
  folder/file icons) opening on hooks.ts; the sidebar brand links back to
  the docs and stays pinned while the demo list scrolls.
- The Perf demo registers its form like every other tab, so View state
  works (the shell only mounts the panel while open, so a closed panel
  costs the benchmark nothing — the copy says to close it while running).
  The benchmark writes `field0` instead of the mid-grid field, so the
  change is visible without scrolling.

## formstand-cli 0.5.3 — 2026-07-10

### Fixed

- Emitted string literals escape U+2028/U+2029 (JSON.stringify leaves the
  JS line separators raw — a syntax error for pre-ES2019 parsers of the
  GENERATED file, and CodeQL's js/bad-code-sanitization).

## formstand-cli 0.5.2 — 2026-07-10

#### Fixed (2026-07 full-repo review)

- Digit-leading schema keys ("2fa", "2ndOwners") emitted invalid
  identifiers (`const 2ndOwnersArray`); pascalCase/camelCase results are
  now underscore-prefixed when they'd start with a digit.
- Array-row fields named JS reserved words ("new", "delete") emitted
  reserved-word `const` declarations in module sections; row bindings now
  use an identifier-safe variant (`new_`).
- A field named after the module prefix (field "contact" in ContactForm)
  collided with the bound `useContactField` hook from `hooks.ts` — a
  duplicate declaration plus self-recursion; component names are now
  deduped against the hook names too (`ContactField2`).
- Boolean-only schemas with `--ui mui --layout module` emitted an
  `adapter.ts` using `ChangeEvent` without importing it.
- `--name` is validated as an identifier (reserved words rejected) instead
  of interpolating verbatim into declarations and file names.
- Cross-drive input/`--out` on Windows produced an unresolvable
  `"./D:/..."` import specifier; the CLI now fails loudly at generation
  time.
- zod's `.nonoptional()` unwrapped transparently, letting an inner
  `.optional()` win — the field's checked `initialValues` annotation then
  failed to typecheck; `.nonoptional()` now re-requires the field.
- A field literally named `__proto__` silently vanished from emitted object
  literals (prototype-setter semantics); it's now emitted as a computed key.
- `--sections panel` with `--ui mui` rendered different chrome per
  `--layout` (single-file used `CardHeader`, module used `Typography` in
  `CardContent`); both emitters now share the module shape, the grid
  strings come from one set of helpers instead of six inline copies, and
  `emitInitialValues`/`blankNeedsCast` read one shared blank-value table so
  they can't drift.

## formstand-cli 0.5.1 — 2026-07-09

### Fixed

- Generated `initialValues` (and array empty-item constants) only use the
  `as unknown as` escape hatch when the blank draft genuinely can't
  typecheck (a required number/date/enum starts `undefined`); every other
  schema gets a checked type annotation, so typos in edited initial values
  are compile errors again.
- `--layout module`: the generated `index.ts` now re-exports `./schema` and
  `./types` alongside `./hooks`, so consumers can type submit handlers and
  server code (`ProfileValues`, `profileSchema`) off the module's public
  API instead of deep-importing its files.

## formstand-cli 0.5.0 — 2026-07-09

### Added

- `--sections flat|panel|collapsible` and `--columns 1|2|3`: minimal visual
  layout options, working with both `--layout single` and `--layout module`
  and all three uis. Sections render as flat headings (default, unchanged
  output), bordered panels, or collapsible sections; fields inside each
  section flow into 1–3 evenly spaced columns, with nested sections
  spanning the full row. Each ui speaks its own dialect: inline styles for
  `plain` (`<details>`/`<summary>` when collapsible), `Card`/`Accordion` +
  `sx` grids for `mui`, Tailwind classes (`md:grid-cols-2`,
  `bg-card … shadow-sm`, `<details>`) for `shadcn`. The defaults emit
  byte-identical output to 0.4.0.

## formstand-cli 0.4.0 — 2026-07-09

### Added

- `--layout module` works with `--ui mui` and `--ui shadcn`: kit modules
  get a shared `adapter.ts` / `adapter.tsx` exporting the adapter the
  single-file backends inline, and field/section files import it. The
  emitted prop builders are now generic over the field's value type
  (matching the documented example adapters), because the module layout's
  typed hooks surfaced what the single-file layout's widened hooks masked —
  `UseFieldReturn<string>` wasn't assignable to a monomorphic builder.
  Emitted kit modules are typechecked in CI against the MUI stub and both
  the shadcn stub and the repo's real Radix components.

### Docs & examples (no package changes)

- Brand pass on the docs site and playground: the formstand mark (a form
  with its green check, resting on a music stand) as logo and favicon, a
  brass/ink palette replacing the stock VitePress indigo, hand-drawn SVG
  feature icons replacing the emoji, and restrained motion (hero float,
  card lift, tab/button transitions, demo fade-in) — all disabled under
  prefers-reduced-motion. The playground gains a branded header and
  focus-visible states.

## formstand-cli 0.3.0 — 2026-07-09

### Added

- `--layout module`: emits a feature-module folder instead of one file —
  `schema.ts` (re-exported in zod mode, generated in type mode), `types.ts`,
  `hooks.ts` (`createForm` + `createFormHooks`, so the whole module shares
  one pre-wired hook API), one file per scalar field (props type + field
  hook + component), one file per top-level object/array section (props
  type + section hook built on the path-scoped dirty/valid flags +
  component), the form body, and `index.ts` — the shape of the Onboarding
  playground demo. `--out` names the folder with all destinations
  pre-checked; without it the files stream to stdout with `// --- file:`
  headers. Emitted modules are typechecked in CI against the library
  source, including hostile-name, colliding-name, and leaf-free schemas.
  Requires formstand ≥ 0.7; `--ui plain` only for now.
- `emitModuleForm` / `joinModuleFiles` join the programmatic API.

## 0.7.0 — 2026-07-09

### Added

- `createFormHooks(form, name?)` — every hook pre-wired to one form, the
  provider-free way to share a module-singleton form. The optional name is
  baked into the hook names at the type level and at runtime
  (`createFormHooks(form, "invoice")` → `useInvoiceField`,
  `useInvoiceFieldArray`, `useInvoiceSelector`, `useInvoiceSelectorShallow`,
  `useInvoiceError`, `useInvoiceIsDirty`, `useInvoiceIsValid`,
  `useInvoiceIsSubmitting`, `useInvoiceSubmitCount`), so a typo'd
  destructure is a compile error; omit the name for unprefixed keys. Every
  bound hook keeps its unbound signature minus the `form` argument — typed
  paths, array item inference, path-scoped flags. Documented alongside
  `createFormContext` with the singleton/SSR caveat; new "Hooks factory"
  playground tab.

### Docs & examples (no package changes)

- New "Onboarding" playground tab: a 26-field, five-section feature module
  built on `createFormHooks` — `schema.ts` / `types.ts` / `hooks.ts`, one
  file per field, one per section (section headers run the path-scoped
  `useIsDirty`/`useIsValid` flags), with the whole folder shown in the
  View code panel.
- The playground's View code panel is syntax-highlighted (Prism, ~25KB —
  read-only, so no editor bundle).

## 0.6.0 — 2026-07-09

### Added

- `useIsDirty(form, path?)` and `useIsValid(form, path?)`: an optional
  typed path scopes the flag to a subtree with the library's usual prefix
  semantics (`"shipping"` covers `shipping.city`; for validity the path's
  own key counts, so array-level errors match their array's path).
  Subscriptions stay boolean-only — the component re-renders when the flag
  flips, not on every keystroke like `useField(...).dirty`. Omitting the
  path keeps the whole-form behavior; schema-less `FieldFormApi`-style
  forms take plain string paths.

## formstand-cli 0.2.2 — 2026-07-09

- Generated array hooks drop the explicit item type
  (`useFieldArray(form, "items")`): formstand ≥ 0.5 infers it from the
  schema through the path — and rejects the old explicit spelling on typed
  forms. On formstand 0.4 the generated code still compiles, with untyped
  items.
- Generated shadcn output defines one `ariaInvalid` helper (used by the
  inlined adapters and the select trigger) instead of repeating the ternary
  four times, and the generated `FieldError` computes the message once —
  cosmetic; runtime behavior unchanged. Internally the MUI and shadcn
  backends now share their emitted snippets (error helper, `BoundFieldProps`,
  the leaf switch), so the generators can't drift.

## 0.5.0 — 2026-07-09

### Breaking

- `useFieldArray` infers the item type from a `Form<TSchema>` and a typed
  path — `useFieldArray(form, "users")` (and template paths like
  `` `albums.${index}.tracks` ``) needs no type argument, and `push`/`insert`
  are typed against the schema's item. Consequently the old explicit
  `useFieldArray<TItem>(form, path)` spelling is a **compile error on typed
  forms** (drop the generic); it remains the way to bind schema-less
  `FieldFormApi` forms, where there is nothing to infer from. A non-array
  path types the items as `never`; a typo'd path is rejected against the
  full `FieldPath` union, like `useField`. Path selectors return
  `UseFieldArrayReturn<unknown>` (dynamic paths carry no type), also like
  `useField`.

### Fixed (site only)

- The deployed playground bundled two copies of React (the formstand alias
  reaches outside the examples package, so its imports resolved the repo
  root's copy) — every tab crashed at startup with a null hooks
  dispatcher. The examples build now dedupes react/zustand/zod and CI
  asserts the bundle holds exactly one React.

### Docs & examples (no package changes)

- The playground demos bind shadcn's `Input`/`Textarea` with the library's
  own exported `textInputProps`/`numberInputProps` — the shadcn adapter now
  covers only the Radix dialect, and the "field has an error" predicate
  lives once in `examples/src/fieldErrors.ts` (shared by both adapters).
- The copy-in shadcn kit is trimmed to what the demos render (Badge/Button
  variants, dead peer-disabled label classes) and every component exports a
  `Readonly` props type.

## formstand-cli 0.2.1 — 2026-07-09

### Fixed

- Leaf-free schemas (no scalar fields anywhere, e.g. an object of empty
  objects) no longer generate non-compiling output in the `mui` and
  `shadcn` backends — the emitted `BoundFieldProps` type referenced
  `FieldFormApi` without importing it. All three backends now have a
  leaf-free typecheck test.
- The shadcn backend's generated output is additionally typechecked in CI
  against the repo's real Radix-based components (not just the structural
  stub), so a shadcn/Radix prop-contract change fails our suite instead of
  the consumer's build.

### Docs & examples (no library package changes)

- Playground: the page chrome stylesheet is unlayered again — cascade
  layers can't be transpiled, so pre-15.4 WebKit (the es2019 target's
  audience) was losing every tab's styling; its selectors are class-scoped,
  so the shadcn utilities are unaffected. The layer-order statement now
  pins Tailwind's canonical `components` slot below `utilities`.
- shadcn kit: sliders take an `aria-label` routed to the Radix Thumb (the
  Root is a `<span>`, so `htmlFor`/`id` never named it); radio-group items
  show error styling via `group-aria-invalid` (Radix doesn't propagate the
  Root's `aria-invalid` to items); the Team demo's rows are memoized with
  stable handlers so keystrokes in one row stop re-rendering the rest.
- Publish workflow: `--provenance` is explicit again (fail-closed — the
  automatic path silently skips attestation when conditions aren't met) and
  the Node pin is `>=24.8`, the first line whose bundled npm meets trusted
  publishing's 11.5.1 floor. CI asserts the root and examples lockfiles
  agree on the deduped UI packages, so the smoke test can't silently
  certify a different build than the deployed playground.

## formstand-cli 0.2.0 — 2026-07-08

### Added

- `--ui shadcn`: generates forms against [shadcn/ui](https://ui.shadcn.com/)
  conventions — components imported from the app's `@/components/ui/*` alias
  (what `npx shadcn add` scaffolds), an inlined adapter speaking the Radix
  dialect (`onCheckedChange`/`onValueChange`, dropdown-close as the blur
  trigger), and `aria-invalid` error styling with a message line. Generated
  output is typechecked in CI against the library source and a structural
  stub of the shadcn components, like the other backends.
- `emitShadcnForm` joins the programmatic API.

### Docs & examples (no library package changes)

- Four shadcn/ui playground demos (Signup, Checkout, Settings, Team) plus
  the formstand→shadcn adapter pattern they showcase —
  `examples/src/shadcn/shadcnAdapter.ts` bridges `useField` to both native
  inputs and the Radix-based widgets (Checkbox, Switch, Select, Slider,
  RadioGroup).
- The playground carries its own copy-in shadcn component kit under a
  scoped Tailwind 4 setup (no preflight; the plain-CSS and MUI demos are
  untouched).

## 0.4.1 — 2026-07-08

### Fixed

- `submit`'s stale-write guard now uses pass ownership (cleared by
  `reset`/`adoptValues`) in addition to the values-reference check — a bare
  `reset()` on a pristine form during an in-flight submit no longer gets
  stale errors and touched marks committed (reference equality couldn't see
  it: reset restores the same `initialValues` reference).
- `restore()` no longer resurrects in-flight validation flags captured in a
  snapshot (`isValidating`/`isValidatingForm` are transient, owned by live
  passes — a restored copy could stick forever).
- `focusFirstError`/`focusField` verify focus against the element's own root
  node, fixing a regression that walked past every candidate inside a shadow
  root and reported failure after moving focus to the wrong control.
- `focusField("")` focuses the form's first focusable control (whole-form
  scope, like its imperative siblings), with the same multi-form
  refuse-to-guess rule as `focusFirstError`.
- `field.setError("string")` is normalized to an array before reaching
  `FieldFormApi.setError`, shielding pre-0.4 custom implementations typed
  for `readonly string[]`.

### Internal

- Validation pass ownership uses unique `Symbol()` tokens — collisions after
  `reset`/`adoptValues` are impossible by construction rather than guarded
  by a never-reset counter invariant.
- Publish workflow fails fast when the pushed tag doesn't match
  `package.json`'s version; the CLI release checklist pushes the release
  commit, not just the tag.

## 0.4.0 — 2026-07-08

### Breaking

- The deprecated `useFormState` / `useFormStateShallow` aliases are removed —
  use `useFormSelector` / `useFormSelectorShallow` (renamed in 0.2.0 because
  React DOM ships its own, deprecated, `useFormState`).
- Bound components' `path` prop is schema-typed when `form` is a
  `Form<TSchema>` (`PathsOf<F>`): typo'd paths are now compile errors, and
  runtime-built strings need the documented cast. A structural `FieldFormApi`
  form keeps plain `string`.
- `focusFirstError`'s root-`""` fallback no longer fires under the default
  `document` scope when the page holds more than one `<form>` — "first
  control" would be a guess, so it returns `false`. Pass the form element
  (e.g. via a ref) as `root`.
- `SubmitResult` gained `{ kind: "error", error }`: when `onValid` throws or
  rejects, `submit` now **resolves** with that result instead of rejecting
  (so `handleSubmit` never leaves an unhandled rejection). Code that relied
  on catching the rejection must check `result.kind === "error"`.
- `adoptValues` now clears the in-flight validation flags
  (`isValidating` / `isValidatingForm`) along with the errors it already
  cleared — the rebase disowns in-flight passes.
- `submit` skips its error/touched state writes when the form was rebased
  while validation was in flight: when `values` changed, when `reset` /
  `adoptValues` ran (including a bare `reset()` on a pristine form, where the
  values reference doesn't change), or when a concurrent
  `submit({ force: true })` re-claimed ownership (the LAST submit's writes
  land). `onValid`/`onInvalid` still run and the result still reports the
  outcome.

### Added

- `focusField(path, root?)` — imperative focus by path (the `setFocus` of
  react-hook-form), sharing `focusFirstError`'s focusability rules.
- `emptyValueForSchema(schema)` is exported — the schema-introspection rule
  behind `useField().emptyValue`, alongside its adapter siblings
  `numberToInputText` / `parseNumberText`.
- `field.setError` (from `useField`) accepts a single string, matching
  `form.setError`. The hook normalizes the shorthand to a one-element array
  before forwarding, so custom `FieldFormApi` implementations typed for
  `readonly string[]` never receive a bare string.
- `focusField("")` focuses the first focusable control in scope (the
  whole-form `""` semantics of the imperative surface); under the default
  `document` scope it refuses to guess between multiple `<form>`s, like
  `focusFirstError`'s root-`""` fallback.
- `validateField` / `validateFieldAsync` targeting a path the schema
  provably cannot contain now warn (once per path per form) — protects the
  docs-sanctioned dynamic-path casts from silent always-valid results.
- Docs: a migrating-from-react-hook-form guide with the full API mapping
  table.

### Fixed

- Array ops no longer strand in-flight `isValidating` flags: flags under the
  path are dropped rather than re-keyed (the completing pass clears the
  original key, so a re-keyed flag could never be cleared).
- In-flight validation passes are owned via unique symbol tokens (unique by
  construction), so a superseded pre-reset validation pass can never collide
  with a post-reset one and clobber its state.
- `restore(snapshot)` clears the transient in-flight flags (`isValidating` /
  `isValidatingForm`) instead of restoring them — in-flight state is owned
  by live passes, never by snapshots, so a restored flag would stick forever.
- `focusFirstError` / `focusField` verify focus against the element's own
  root (`getRootNode().activeElement`), so controls inside a shadow root are
  no longer reported as unfocused (`document.activeElement` retargets to the
  shadow host).
- `validateFieldAsync("")` delegates to the whole-form pass, so its pending
  state lives in `isValidatingForm` instead of `isValidating[""]`.
- `focusFirstError` / `focusField` report success only when a control
  actually **holds** focus — hidden, disabled, closed-`<dialog>`, and
  focus-refusing matches are passed over for the next candidate in DOM
  order.
- `dirtyFields()` / `diff()` report an object that diverges only by an
  `undefined`-valued key, agreeing with `useIsDirty`.
- `SelectField` tolerates duplicate option values (React keys no longer
  collide).
- `useField` typo errors blame the path argument against the full
  `FieldPath` union instead of blaming the form argument.

## 0.3.0 — 2026-07-04

### Added

- `numberToInputText`, `parseNumberText` (and the `ParsedNumberText` type)
  are exported — the number-text rules the built-in bindings use, so
  adapters for third-party UI kits can share them instead of re-deriving.
  This is the minimum formstand version for `formstand-gen --ui mui` output.

### Docs & examples (no package changes)

- Five Material UI 9 playground demos plus the ~60-line formstand→MUI
  adapter pattern they showcase.
- `formstand-cli` (`formstand-gen`) lives in the repo: generates form
  components from a zod schema or TypeScript type. Published separately.

## 0.2.0 — 2026-07-02

The result of a full-repo review pass (37 items across correctness, API
gaps, robustness, testing, tooling, and docs — the working log lived in
`TODO.md`, retired after release; see the git history for the play-by-play).

### Breaking

- The package is named **formstand** (`zustand-forms` is taken on npm) —
  update imports accordingly.
- Errors are split into two stored channels: `FormState.schemaErrors`
  (validation-owned, rebuilt every pass) and `FormState.serverErrors`
  (app-owned via `setError`/`setErrors`, invisible to validation).
  `FormState.errors` remains the map hooks read but is now derived from the
  channels (schema wins at a key, server shows where the schema is silent) —
  patch the channels through `updateState` (its patch type omits `errors`),
  not `errors`. Consequences: `setErrors` replaces only the server channel
  (schema errors persist until the next pass), and `restore` re-derives the
  merged map from the snapshot's channels — snapshots persisted under an
  older state shape lose their error state on restore.
- `FormState.dirty` is removed; dirtiness is derived from `values` vs
  `initialValues` everywhere (`useField().dirty`, `useIsDirty`,
  `dirtyFields()`, `diff()`).
- `submit` resolves a discriminated `SubmitResult` — `{ kind: "valid", data }`,
  `{ kind: "invalid", errors }`, or `{ kind: "skipped" }` — instead of a
  ran/skipped boolean.
- The imperative write surface is typed: `setValue`, `setTouched`, `setError`,
  `clearErrors`, `validateField(s)`, and the array ops take `FieldPath`-typed
  paths (and value types are checked). Runtime-built path strings need a cast.
- Sync `validate` / `validateField` / `validateFields` no longer throw on
  async schemas; they start the async pass and return a
  `{ kind: "pending", promise }` result (`validateFields` returns the
  `Promise<boolean>` itself).
- Whole-form async validation state moved from the `"__form__"` key in
  `isValidating` to a dedicated `FormState.isValidatingForm` boolean.
- `useFormState` / `useFormStateShallow` are renamed to `useFormSelector` /
  `useFormSelectorShallow` (old names remain as deprecated aliases).
- `SelectProps` is no longer generic; `NumberFieldProps` drops the unused
  `step` prop; `UseFieldReturn` gains a `path` property.

### Fixed

- Array ops and `setValues` now update the dirty map (`useIsDirty`, `diff()`,
  `dirtyFields()` were blind to them).
- Field-level validation parses just the field's subschema when possible (no
  more firing every async refine in the form on unrelated keystrokes) and
  writes/clears errors by path prefix.
- Manual/server errors set via `setError` survive full-form validation passes
  the schema is silent on.
- Zod `invalid_union` branch issues are flattened to field-level paths.
- `SelectField` stays controlled while the value is `undefined`.
- `useFieldArray` id reconciliation is concurrent-render-safe (derived state
  instead of render-phase ref mutation) and keyed on form + path.
- Failed submits mark errored fields touched; `NumberField` rejects
  `Infinity`, treats whitespace as empty, and reflects external writes while
  focused; Dates compare by timestamp in dirty tracking; array ops validate
  indices; error arrays keep reference identity across passes; paths respect
  the existing container (records with numeric keys are no longer arrayified).

### Added

- Accessibility wiring on all bound components (`name`, `aria-invalid`,
  `aria-describedby`, `role="alert"`) and `ref` support; `focusFirstError`.
- `reset(nextInitial, { keepErrors, keepTouched, keepSubmitCount })` (no
  `keepDirty` — dirtiness is derived from values vs `initialValues`, which
  reset makes equal), `resetField(path)`, `getFieldState(path)`, `SelectField` `placeholder`,
  `setError` accepts a single string, `"onTouched"` / `"all"` validation
  modes, and `FieldPath` support for optional/nullable object levels.
- `useForm` warns once when the schema reference changes after mount.

### Internal

- CI workflow (typecheck + lint + test + build), ESLint flat config with
  typescript-eslint and eslint-plugin-react-hooks, vitest 4 + jsdom 29,
  V8 coverage (`npm run test:coverage`), Testing Library auto-cleanup via a
  vitest setup file, fake-timer debounce tests, StrictMode coverage, and
  publish metadata (`repository`, `author`, `engines`, split `types`
  conditions for ESM/CJS).

## 0.1.0

Initial release.
