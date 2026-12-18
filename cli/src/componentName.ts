import { isReservedWord } from "./casing";

// The rule for a component name the user types, in ONE place: the --name
// flag (cli.ts) and the wizard's name question (wizard.ts) both ask here.
// They used to carry a copy each, and the copies drifted: the flag grew the
// uppercase rule, the wizard did not, so the wizard accepted `profileForm`,
// asked every remaining question, and the command it composed was then
// refused by the flag parser. Each caller words its own message (the flag
// names --name and echoes the value, the wizard re-asks), which is why the
// verdict is a value and not a string.

export type ComponentNameCheck =
  | Readonly<{ kind: "ok" }>
  // Not a declarable identifier (or a reserved word). The name is
  // interpolated verbatim as a declared identifier and, in the module
  // layout, as file names and the index.ts export.
  | Readonly<{ kind: "not-identifier" }>
  // A valid identifier that does not start with an uppercase letter. The
  // name is also a JSX tag in the generated spec, and JSX reads a
  // lowercase-first tag as a DOM element: the file parsed, typechecked,
  // and rendered an unknown HTML tag at run time. `suggestion` is the same
  // name with its first letter raised.
  | Readonly<{ kind: "lowercase-first"; suggestion: string }>;

export const checkComponentName = (value: string): ComponentNameCheck =>
  !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(value) || isReservedWord(value)
    ? { kind: "not-identifier" }
    : !/^[A-Z]/.test(value)
      ? {
          kind: "lowercase-first",
          suggestion: `${value.charAt(0).toUpperCase()}${value.slice(1)}`,
        }
      : { kind: "ok" };
