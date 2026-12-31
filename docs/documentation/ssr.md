# SSR and Next.js

formstand is client state, a zustand store driving controlled inputs. Server rendering touches that in exactly three places: where the form object is **created**, what its **initial values** are, and when **persistence** runs. Get those right and the rest is ordinary React.

## The rule of thumb

Use `useForm` inside a `"use client"` component. That's it for most apps:

```tsx
"use client";

import { useForm, TextField } from "formstand";
import { profileSchema } from "./profileSchema";

export function ProfileForm() {
  const form = useForm(profileSchema, { initialValues: { name: "" } });
  return <TextField form={form} path="name" label="Name" />;
}
```

`useForm` creates the store **per component instance**, so every request's render gets its own and nothing is shared across users. Server components can't call hooks at all, so the boundary is enforced by Next itself: put the form in a client component and pass server data down as props.

## Why `createFormHooks` needs care on the server

`createFormHooks(form, name)` is built on a **module-scope singleton**, which is its whole point in an SPA: one form, importable hooks, no provider. On a server, module scope is shared **across requests in the same process**:

```ts
// hooks.ts: module scope means ONE store per server process, not per request
export const profileForm = createForm(profileSchema, { initialValues });
export const { useProfileField } = createFormHooks(profileForm, "profile");
```

During SSR, every concurrent request rendering this form reads (and could write) the *same* store. For a form that only ever renders its initial values on the server, which is the normal case since users type on the client, the practical exposure is small: the server render reads pristine initial state, and hydration hands over to a client-side store that behaves like the SPA case. But two things must stay true:

1. **Never write to the form during render or in server code.** A `setValue` on the server mutates state visible to other requests.
2. **Initial values must be static.** Anything per-request (the logged-in user's data) must NOT be baked into the module singleton.

When either of those doesn't hold, don't use the singleton on the server. The alternatives:

### Per-request data: `useForm` + `createFormContext`

The provider pattern gives you the module's ergonomics with per-mount lifetime:

```tsx
"use client";

const { Provider: ProfileFormProvider, useFormContext } =
  createFormContext<typeof profileSchema>();

// Fields anywhere in the subtree reach the form through useFormContext().
const NameField = () => (
  <TextField form={useFormContext()} path="name" label="Name" />
);

export function ProfileFormRoot({ initial }: { initial: ProfileValues }) {
  const form = useForm(profileSchema, { initialValues: initial });
  return (
    <ProfileFormProvider form={form}>
      <NameField />
    </ProfileFormProvider>
  );
}
```

Server component fetches → passes `initial` as a prop → each request/mount gets its own store, and the subtree still avoids prop-drilling.

### Client-only singletons: `next/dynamic` with `ssr: false`

If you want `createFormHooks` exactly as-is, render its consumer client-only:

```tsx
const OnboardingForm = dynamic(() => import("./OnboardingForm"), { ssr: false });
```

No server render and no shared-module concern, at the cost of the form not being in the initial HTML.

## React 19 form actions

`useFormAction` and `useFormActionState` bind a form to the actions world (`<form action={...}>`, `useActionState`, server actions) with the same contract `handleSubmit` gives the onSubmit world: the schema validates **before** the action runs, `isSubmitting`/`submitCount` track it, a failed submission writes errors and marks its fields touched, and a throwing action goes through `onError` (dev builds warn when nothing observes a failure).

The handler receives parsed, typed data, not `FormData`: formstand inputs are controlled, so the store is the source of truth and the schema has already judged it. The raw `FormData` still arrives as the last argument for what only it carries: uncontrolled inputs sharing the `<form>`, file pickers.

```tsx
// Plain action:
const save = useFormAction(form, async (data) => {
  await api.save(data);         // data: z.output<typeof schema>
}, { onError: () => form.setError("", "Could not save. Try again.") });

<form action={save}>...</form>

// With result state: the handler shape mirrors useActionState's
// (prevState, payload), with parsed data spliced in, so a "use server"
// function slots straight in:
const [result, saveAction, isPending] = useFormActionState(
  form,
  saveProfile,                  // async (prev, data, formData) => NextState
  { status: "idle" } as SaveState,
);
```

A submission that fails validation returns the **previous** state unchanged: the field errors already live in the form store where the bound components read them, so the action state stays what it is: the last verdict an action actually produced.

One rule that holds on every path: a `"use server"` function must parse `data` with the same schema on the server, every time it runs. The bridge validates in the browser before calling the action, but a server action is a network endpoint, and any client can invoke it with arbitrary arguments; the `data` it receives is typed as `z.output<typeof schema>` only because the client promised so. The bridge shapes the hydrated experience (errors in the store, touched fields, pending state); it is not a guard the server can rely on.

The server can judge the data with formstand's own validation, so its errors come back in the shape the form uses. `formstand/core` is the library without React: `createForm`, the validation functions, the path helpers and `persistForm`. Next.js accepts either entry in server code. Plain Node, such as a separate API server or a worker, needs `formstand/core`, because the main entry imports React.

```ts
"use server";

import { validateSync } from "formstand/core";
import { profileSchema } from "./profileSchema";

export async function saveProfile(data: unknown) {
  // The cast only names the input: validateSync is what judges it.
  const result = validateSync(profileSchema, data as ProfileValues);
  if (result.kind === "invalid") return { ok: false, errors: result.errors };
  await db.save(result.data);
  return { ok: true };
}
```

`result.errors` is the same path-keyed map the form uses, so the client can hand it to `form.setErrors`. Use `validateAsync` when the schema has async rules.

The repo carries this as a running app: [`examples/next`](https://github.com/Scrumrot/formstand/tree/main/examples/next) is an app router page whose client form submits through `useFormActionState` to a `"use server"` action that parses the payload with the same schema before doing anything, with the rejection path shown end to end. CI builds it with `next build` against the published formstand on every push, and the suite renders the form and runs the action in-process against the source.

Two honest notes. This is a *client-side* integration: React's no-JS progressive enhancement only works when the server action itself is passed to the form, which by definition skips any client wrapper. For that path the server parse above is the only validation there is, and the bridge is the hydrated experience on top of it. And React 19's post-action reset only clears **uncontrolled** fields; formstand inputs are controlled, so the form's values survive the action untouched.

## Hydration checklist

- **Deterministic initial values.** `new Date()`, `Math.random()`, or locale-formatted strings in `initialValues` render differently on server and client, which is a hydration mismatch. Compute per-request values on the server and pass them in, or set them in an effect after mount.
- **Persistence runs in effects.** `localStorage` doesn't exist on the server. Call [`persistForm`](./state#persistence) (or any storage access) inside `useEffect`, never during render:

  ```tsx
  useEffect(() => {
    const handle = persistForm(form, { key: "profile-draft" });
    return handle.dispose;
  }, [form]);
  ```

- **`focusField` / `focusFirstError` are DOM calls.** Safe to import anywhere (they touch the DOM only when called), but call them from event handlers or effects.
- **The generated modules are client modules.** `formstand-gen --layout module` output uses `createFormHooks`, so add `"use client"` at the top of the module's files when dropping one into an App Router project, and treat it per the singleton rules above.

## React Native and other DOM-free runtimes

The library is split along one line, and the split is checked in CI rather than promised.

**DOM-free: the core and the hooks.** `createForm` and everything in `src/core` (paths, validation, the store, `persistForm`'s logic, `diff`, snapshots), plus `useForm`, `useField`, `useFields`, `useFieldArray`, `useVariantField`, `useFormSteps`, `useFormAction`, `useFormActionState`, `usePersistForm`, the flag and selector hooks, `createFormContext` and `createFormHooks`. CI compiles exactly this set with `lib: ["ES2022"]` and no DOM types, against a declaration of the only host globals it uses: `console` for the dev warnings, `setTimeout`/`clearTimeout` for the debouncer, an optional `process.env` for the build gates, and an optional `localStorage` for `persistForm`'s default storage. React Native (Hermes), Node, Deno and workers all provide those. The release smoke test also imports the built package under plain Node with no DOM.

**DOM-only: the browser surface.** The bound components (`TextField` and friends), the prop builders (`textInputProps`, `numberInputProps`, `selectProps`, `checkboxProps`, `dateInputProps`), `useMaskedInput`, `useNumberInput`, `focusField` and `focusFirstError`, and the `formstand/devtools` panel. They are typed against DOM events and elements and are not meant for native views.

So a React Native form binds `useField` results to `TextInput` by hand, the way the hand-rolled playground demos do with `<input>`:

```tsx
const name = useField(form, "name");
<TextInput
  value={name.value ?? ""}
  onChangeText={name.setValue}
  onBlur={name.onBlur}
  accessibilityInvalid={name.error !== undefined}
/>
```

Two caveats, stated plainly. `persistForm` wants a **synchronous** storage (`getItem` returning a string or null); React Native's AsyncStorage is asynchronous, so either pass a synchronous adapter (MMKV-style libraries fit the contract) or persist by hand with `watchValues` and restore through `initialValues`. And the statement above is a typecheck and a Node import, not a shipped Expo app: nothing in the core reads the DOM, but the library's own test suite runs under jsdom, so native-specific behaviour (keyboard handling, `TextInput` quirks) is yours to test.
