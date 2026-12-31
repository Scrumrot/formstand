// formstand/core: the form without React, for code that runs in plain Node. The
// main entry imports React, so it cannot load where React is not installed,
// nor as an ES module under React's server build, which has no createContext
// to import. (Next.js bundles server code and gets past both: the main entry
// works there.) Nothing under src/core imports React, and
// tests/core-entry.test.ts keeps it so.
//
// This file is also the main entry's list of these names (src/index.ts
// re-exports it whole), so an export added here is in both.
export { createForm } from "./createForm";
export type {
  Form,
  CreateFormOptions,
  SubmitHandler,
  InvalidSubmitHandler,
  SubmitOptions,
  SubmitResult,
  ResetOptions,
  ReadonlyStoreApi,
  FieldSnapshot,
  // The path type the error writers and field validators take: FieldPath
  // plus the root "" (a schema-wide refine's key).
  ErrorPath,
} from "./createForm";
export type {
  FormState,
  ErrorMap,
  BoolMap,
  UnreadableInput,
} from "./types";
export { parsePath, getAtPath, setAtPath } from "./path";
export type { PathSegment } from "./path";
export type {
  // The array-path filter and item type the array ops and useFieldArray
  // are typed with; ArrayPathsOf below is the form-level spelling.
  ArrayFieldPath,
  ArrayItemOf,
  DefaultPathDepth,
  FieldPath,
  FieldValue,
  PathDepth,
} from "./fieldPath";
export {
  flattenIssues,
  validateSync,
  validateAsync,
  isAsyncRequiredError,
  // The schema-introspection rule behind useField's emptyValue — exported so
  // adapters for other UI kits can share it (like numberToInputText /
  // parseNumberText below).
  emptyValueForSchema,
  isClearableSchema,
} from "./validation";
export type {
  ValidationResult,
  SettledValidationResult,
  FieldValidationResult,
  SettledFieldValidationResult,
  FieldsValidationResult,
  SettledFieldsValidationResult,
} from "./validation";
export { shouldValidateOn } from "./mode";
export type { ValidationMode, ValidationTrigger } from "./mode";
export { persistForm } from "./persist";
export type {
  PersistStorage,
  PersistOptions,
  PersistHandle,
} from "./persist";
