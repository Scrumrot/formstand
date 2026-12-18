import type { z } from "zod";
import type { Form } from "../core/createForm";
import type {
  DefaultPathDepth,
  FieldPath,
  FieldValue,
  PathDepth,
} from "../core/fieldPath";
import {
  type FieldFormApi,
  type UseFieldOptions,
  type UseFieldReturn,
  useField,
} from "./useField";

// Discriminated-union support. A z.discriminatedUnion field types its value
// as a union of variant objects, and FieldPath<T> only exposes the keys
// COMMON to every union member (via `keyof T`) — so the DISCRIMINANT binds
// with plain useField (it's common), but a variant-specific field
// ("payment.cardNumber", present only in the card branch) resolves to a
// path FieldPath omits. useVariantField is the typed accessor for those.
//
// It binds `${unionPath}.${field}` and types the result as the field's value
// across every variant that declares it, widened with `| undefined` because
// the field is absent while a different variant is active:
//
//   const method = useField(form, "payment.method");        // discriminant
//   const cardNumber = useVariantField(form, "payment", "cardNumber");
//   // -> UseFieldReturn<string | undefined>, rendered when method.value === "card"
//
// The hook is called unconditionally (React's rules) — every variant's
// fields bind every render; you render the matching ones based on the
// discriminant. Runtime behavior is exactly useField on the joined path.
//
// Gate WRITES on the discriminant too, not just rendering: the returned
// setter writes `${unionPath}.${field}` regardless of the active variant, so
// calling a card field's setValue while the paypal variant is active injects
// a stray key into the stored object. z.discriminatedUnion strips it on
// parse (validation looks clean), but dirtyFields()/persistForm see the
// polluted shape. Render the matching fields only — as the example shows —
// and their setters fire only for the active variant. formstand-gen's output
// follows this; hand-written forms must too.

// The value of variant path `TField` across the members of union `V` that
// resolve it. Distributes over V: each member contributes its FieldValue
// when TField is one of ITS typed paths, never otherwise; the union of
// those is the result. `| undefined` is added by the caller (the field is
// absent while another variant is active). Since 0.20 TField is a PATH,
// not just a key — "size.w" reaches inside a variant-only object — so the
// resolution rides the same FieldPath/FieldValue machinery as useField
// (leaf classification, tuple positions, and the depth budget included;
// the budget applies to the path WITHIN the variant, the union path
// having already been budget-checked by its own binding).
export type VariantFieldValue<V, TField extends string> = V extends unknown
  ? // No FieldPath gate needed: FieldValue resolves a path a member does
    // not declare to `never` (StepValue's miss arm), so non-declaring
    // members drop out of the union by themselves — and the constraint
    // side (VariantFieldPath) already vouches that SOME member declares
    // it.
    FieldValue<V, TField>
  : never;

// The variant-only field keys of union `V`: every member's keys minus the
// keys shared by all members (the discriminant and any other common field,
// which bind with plain useField). `keyof V` on a union is ALREADY the
// common keys (the intersection) — it must NOT distribute, or it would
// equal AllKeys and leave no variant keys. AllKeys distributes to collect
// every member's keys.
type CommonKeys<V> = keyof V;
type AllKeys<V> = V extends unknown ? keyof V : never;
export type VariantKeys<V> = Exclude<AllKeys<V>, CommonKeys<V>> & string;

// Every typed path of every member — FieldPath distributes over the union
// — minus the paths ROOTED at a common key: the discriminant and other
// common fields (and anything under them) bind with plain useField, so
// offering them here would just duplicate the plain hook with a widened
// `| undefined`. What remains is exactly what FieldPath on the union
// cannot offer: variant-only keys and every path INSIDE them
// ("cardNumber", "size", "size.w", "lines.0.qty").
export type VariantFieldPath<
  V,
  D extends PathDepth = DefaultPathDepth,
> = Exclude<
  V extends unknown ? FieldPath<V, D> : never,
  (CommonKeys<V> & string) | `${CommonKeys<V> & string}.${string}`
> &
  string;

// The paths in `TValues` whose value is a discriminated union — an object
// whose members don't all share the same keys. Kept permissive (any
// top-level or nested key reaching a union of objects); misuse on a
// non-union path yields `never` field keys, so the call simply won't
// typecheck a field argument.
// One segment's value, looked up PER MEMBER when TValues is itself a union:
// `keyof` on a union is the common keys only, so a union nested inside
// another union's variant ("shape.detail", where detail exists on one
// shape) resolved to never and neither spelling of the nested bind
// compiled. Distributing collects the value from every member that
// declares the key; members without it contribute nothing.
type MemberValueAt<TValues, K extends string> = TValues extends unknown
  ? K extends keyof TValues
    ? TValues[K]
    : never
  : never;

export type UnionValueAt<TValues, P extends string> = [
  MemberValueAt<TValues, P>,
] extends [never]
  ? UnionValueAtDeep<TValues, P>
  : // NonNullable is essential: for an OPTIONAL/nullable union field the
    // resolved value includes undefined, which collapses `keyof V` to never
    // — VariantKeys would then leak EVERY key (discriminant included) and
    // the whole guard inverts. Strip the nullish part first.
    NonNullable<MemberValueAt<TValues, P>>;

type UnionValueAtDeep<TValues, P extends string> = P extends keyof TValues
  ? NonNullable<TValues[P]>
  : TValues extends readonly (infer Item)[]
    ? // Array rows: a numeric segment — a literal "0" or the `${number}`
      // a template path like `pavements.${index}` produces — selects the
      // ELEMENT type, so a union that IS the row item resolves the same
      // way a static object path does. (`keyof` above cannot do this:
      // an array's numeric index signature is `number`, and the string
      // segment types never extend it.) Without this branch every
      // row-indexed union path collapsed the field keys to `never`,
      // making unions inside array rows unbindable — the exact wall the
      // generated array-row TODO used to steer people into.
      P extends `${number}`
      ? NonNullable<Item>
      : P extends `${infer Head}.${infer Tail}`
        ? // Tuple positionality first: a tuple's keyof carries its literal
          // indices, so "wrap.0.pay" resolves element 0's OWN shape
          // instead of the all-elements union `Item` (whose keyof
          // collapses to common keys and killed the variant-key set). A
          // plain array's keyof has no numeric-string members, so it
          // falls through to the element branch unchanged.
          [MemberValueAt<TValues, Head>] extends [never]
          ? Head extends `${number}`
            ? UnionValueAt<NonNullable<Item>, Tail>
            : never
          : UnionValueAt<NonNullable<MemberValueAt<TValues, Head>>, Tail>
        : never
    : P extends `${infer Head}.${infer Tail}`
      ? [MemberValueAt<TValues, Head>] extends [never]
        ? never
        : UnionValueAt<NonNullable<MemberValueAt<TValues, Head>>, Tail>
      : never;

// The readable-error trap-guard, mirroring useField's/useFieldArray's: an
// explicit type argument (`useVariantField<string>(typedForm, "payment",
// "cardNumber")`) arity-matches ONLY the one-type-parameter overloads, and
// the structural one's `schema?: undefined` brand then rejects the Form
// with a baffling "... not assignable to type 'undefined'". The error
// overload below intercepts that shape — TValue defaults to this unexported
// sentinel, which inferred calls can never escape (TValue has no inference
// site), collapsing `unionPath` to `never`; an explicit TValue on a
// schema-carrying form instead types `unionPath` as a string-literal
// instruction the compiler blames the argument with.
declare const inferredCallsOnly: unique symbol;
interface InferredTypeArg {
  readonly [inferredCallsOnly]: typeof inferredCallsOnly;
}

// Overload order mirrors useField (and is just as deliberate): the trap
// guard sits before the widened structural overload, and the typed overload
// sits LAST so a bad union path / field name on a Form<TSchema> is blamed
// on that argument against the real union instead of on the form argument.
export function useVariantField<TValue = InferredTypeArg>(
  form: FieldFormApi & Readonly<{ schema: z.ZodType }>,
  unionPath: TValue extends InferredTypeArg
    ? never
    : "Remove the explicit type argument: a schema-typed form infers the variant value from the union path and field",
  field: string,
  options?: UseFieldOptions,
): UseFieldReturn<TValue | undefined>;
// Schema-less forms keep the plain-string, caller-typed shape. The
// `schema?: undefined` brand forces a real Form past this widened overload
// (Form has `schema: TSchema`, not undefined).
export function useVariantField<TValue = unknown>(
  form: FieldFormApi & { readonly schema?: undefined },
  unionPath: string,
  field: string,
  options?: UseFieldOptions,
): UseFieldReturn<TValue | undefined>;
// D is recovered from the form argument (the Form type's "~pathDepth"
// marker). It sits LAST with a default, so pre-existing explicit
// instantiation expressions like
// `typeof useVariantField<typeof schema, "payment", "cardNumber">` keep
// their arity.
export function useVariantField<
  TSchema extends z.ZodType,
  P extends string,
  // The DEFAULT depth budget on purpose, not D: a constraint may not
  // consume a later type parameter before inference resolves it — TS
  // substitutes D's CONSTRAINT (the whole PathDepth union) while checking
  // TField, which collapses the offered paths to never. Variant subtrees
  // are shallow by construction (they sit under an already-budgeted union
  // path), so the fixed default costs nothing real.
  TField extends VariantFieldPath<UnionValueAt<z.input<TSchema>, P>>,
  D extends PathDepth = DefaultPathDepth,
>(
  form: Form<TSchema, D>,
  unionPath: P,
  field: TField,
  // The same per-field options useField takes (debounceMs): a variant
  // field is an ordinary field that FieldPath could not name.
  options?: UseFieldOptions,
): UseFieldReturn<
  VariantFieldValue<UnionValueAt<z.input<TSchema>, P>, TField> | undefined
>;
export function useVariantField(
  form: FieldFormApi,
  unionPath: string,
  field: string,
  options?: UseFieldOptions,
): UseFieldReturn<unknown> {
  // Structural string-path bind: the joined path is exactly what a variant
  // field lives at; only its TYPE was unreachable through FieldPath, so the
  // runtime is ordinary useField.
  // A union at the root has no prefix. The bare template made ".code" of
  // it, which read undefined and wrote the value under a "" key.
  return useField(
    form as FieldFormApi & { readonly schema?: undefined },
    unionPath === "" ? field : `${unionPath}.${field}`,
    options,
  );
}
