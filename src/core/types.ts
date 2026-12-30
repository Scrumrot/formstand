import type { ValidationMode } from "./mode";

export type ErrorMap = Readonly<Record<string, readonly string[]>>;

export type BoolMap = Readonly<Record<string, boolean>>;

// Text a bound input shows that does not read as a value ("24O0" in a number
// field, a phone number one digit short). `message` overrides the words the
// field's own schema would use for it.
export type UnreadableInput = Readonly<{ text: string; message?: string }>;

// No dirty map: dirtiness is derived (a field is dirty when its value slice
// differs structurally from initialValues), so it can't drift from the values
// the way a writer-maintained map can. See isFieldDirty / dirtyFields().
export type FormState<TValues> = Readonly<{
  values: TValues;
  initialValues: TValues;
  // The user-visible error map, derived whenever either channel below is
  // written: the schema's message wins at a key, server entries show where
  // the schema is silent. Root-level messages (schema-wide refine, form-level
  // server failure) live at the "" key. Never write this directly — write
  // the channels.
  errors: ErrorMap;
  // Validation-owned: rebuilt by every full pass, spliced by field-scoped
  // passes. Apps never write it.
  schemaErrors: ErrorMap;
  // App-owned (setError/setErrors/clearErrors): validation never touches it,
  // so a background pass can't wipe a "username taken" verdict. An entry
  // releases when the value on its spine changes (the path, a descendant, or
  // an ancestor), when a field-scoped validation targets its path, or via
  // clearErrors/reset/adoptValues.
  serverErrors: ErrorMap;
  // Input-owned (setUnreadable): what the user typed where it did not read as
  // a value, by path. The value underneath is still the last one that did, so
  // every validation reports these paths as invalid: submitting would send
  // something the user cannot see. Entries release by the serverErrors rule.
  // Optional because a hand-rolled store or an older snapshot has none.
  unreadable?: Readonly<Record<string, UnreadableInput>>;
  touched: BoolMap;
  isSubmitting: boolean;
  submitCount: number;
  isValidating: BoolMap;
  // Whole-form async validation in flight (validateAsync, or a validate() /
  // validateField("") that routed itself to the async pass). Field-level
  // passes use per-path keys in `isValidating`. Submit does NOT set it:
  // its own parse is tracked by isSubmitting.
  isValidatingForm: boolean;
  mode: ValidationMode;
  reValidateMode: ValidationMode;
}>;
