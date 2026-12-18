import type { z } from "zod";
import type { Form, SubmitResult } from "../core/createForm";
import type { FieldValidationResult } from "../core/validation";
import type {
  DefaultPathDepth,
  FieldPath,
  FieldValue,
  PathDepth,
} from "../core/fieldPath";
import { flagAt } from "../core/maps";
import { shouldValidateOn } from "../core/mode";

// formstand/testing: drive a form in tests the way the HOOKS drive it —
// mode-gated validation included — without mounting components. Tests
// that call form.setValue directly get the imperative, validation-silent
// write (correct for the imperative API, wrong for simulating a user),
// and re-deriving the change/blur gates by hand is exactly the kind of
// mode-semantics knowledge a test should not have to carry. These
// helpers restate useField's own recipes over the core API, so a test
// exercises the same validation flow a rendered input would, at store
// speed. They are framework-agnostic on purpose: they return plain data
// and write plain state; your test runner's assertions do the judging.

// A user edit: write the value, then validate under the CHANGE gate —
// exactly useField's setValue, including the no-op guard (writing the
// identical value leaves state untouched, so the gate is skipped too).
// Returns the validation's result when the gate validated (so a test that
// hit an async refine can `await result.promise` instead of guessing a
// delay), undefined when it did not.
export const fillField = <
  TSchema extends z.ZodType,
  P extends FieldPath<z.input<TSchema>, D>,
  D extends PathDepth = DefaultPathDepth,
>(
  form: Form<TSchema, D>,
  path: P,
  value: FieldValue<z.input<TSchema>, P>,
): FieldValidationResult | undefined => {
  const before = form.store.getState();
  form.setValue(path, value);
  const state = form.store.getState();
  if (state === before) return undefined;
  return shouldValidateOn(
    "change",
    state.mode,
    state.reValidateMode,
    state.submitCount > 0,
    flagAt(state.touched, path),
  )
    ? form.validateField(path)
    : undefined;
};

// A user leaving the field: mark it touched, then validate under the
// BLUR gate — exactly useField's onBlur. Same return as fillField.
export const blurField = <
  TSchema extends z.ZodType,
  D extends PathDepth = DefaultPathDepth,
>(
  form: Form<TSchema, D>,
  path: FieldPath<z.input<TSchema>, D>,
): FieldValidationResult | undefined => {
  form.setTouched(path, true);
  const state = form.store.getState();
  return shouldValidateOn(
    "blur",
    state.mode,
    state.reValidateMode,
    state.submitCount > 0,
    true,
  )
    ? form.validateField(path)
    : undefined;
};

// Edit-then-leave, the way a user fills a form field. The common case in
// a test that wants touched-gated error UIs to show what they would show.
// Returns the blur's result (the later of the two passes) when the blur
// gate validated, else the fill's: under mode "onChange", and after a
// submit with the default reValidateMode, the fill runs the pass and the
// blur does not, and a test awaiting an async rule needs that pending
// result rather than undefined.
export const fillAndBlurField = <
  TSchema extends z.ZodType,
  P extends FieldPath<z.input<TSchema>, D>,
  D extends PathDepth = DefaultPathDepth,
>(
  form: Form<TSchema, D>,
  path: P,
  value: FieldValue<z.input<TSchema>, P>,
): FieldValidationResult | undefined => {
  const filled = fillField(form, path, value);
  const blurred = blurField(form, path);
  // Both gates fired (mode "all", or a touched field under "onTouched"):
  // the blur's pass is the one handed back, and the fill's is superseded.
  // Nobody can await that one, so a refinement that throws in it is
  // observed here; left alone it failed the test run as an unhandled
  // rejection the test had no way to catch.
  if (blurred !== undefined && filled?.kind === "pending") {
    void filled.promise.catch(() => undefined);
  }
  return blurred ?? filled;
};

// Fill several fields in one call: entries are applied in order, each
// through the full fillField recipe. Each value is typed from its own key
// (a mapped type over the path union), the same contract fillField has
// per call: `fillFields(form, { age: "x" })` is a compile error exactly
// as `fillField(form, "age", "x")` is. Fixtures that are genuinely
// runtime-keyed cast at the call site.
//
// Returns each entry's fillField result, in the order given, so a test
// over an async rule has the pending passes to await: with nothing handed
// back the test could only guess at a delay, and a refinement that threw
// in one of them failed the run as an unhandled rejection.
export const fillFields = <
  TSchema extends z.ZodType,
  D extends PathDepth = DefaultPathDepth,
>(
  form: Form<TSchema, D>,
  values: Readonly<{
    [P in FieldPath<z.input<TSchema>, D>]?: FieldValue<z.input<TSchema>, P>;
  }>,
): readonly (FieldValidationResult | undefined)[] =>
  Object.entries(values).map(([path, value]) =>
    fillField(
      form,
      path as FieldPath<z.input<TSchema>, D>,
      value as never,
    ),
  );

// Submit with a no-op handler and hand back the SubmitResult: "valid"
// carries the parsed z.output data, "invalid" the ErrorMap (written to
// the store and marked touched, like any failed submit), "error" cannot
// occur (the handler cannot throw), and "skipped" means a submit was
// already in flight. Await it and switch — the discriminant does the
// asserting-shape work.
export const submitForm = <
  TSchema extends z.ZodType,
  D extends PathDepth = DefaultPathDepth,
>(
  form: Form<TSchema, D>,
): Promise<SubmitResult<z.output<TSchema>>> => form.submit(() => undefined);
