import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createForm } from "../../src/core/createForm";
import { FormstandDevtools } from "../../src/devtools/FormstandDevtools";
import { leafPaths } from "../../src/devtools/paths";
import { DateField } from "../../src/react/fields";
import { focusField, focusFirstError } from "../../src/react/focusError";
import type { FieldFormApi } from "../../src/react/useField";
import { useFieldArray } from "../../src/react/useFieldArray";
import { useVariantField } from "../../src/react/useVariantField";
import { useVariantFieldArray } from "../../src/react/useVariantFieldArray";

// Regression pins for the December 2026 edge-case review: the bindings,
// the focus helpers and the devtools panel.

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("DateField over a date that is already held", () => {
  // The picked day was rebuilt through the Date constructor to keep the
  // held time of day, and the constructor reads a year under 100 as 19xx.
  it("keeps a year under 100, and the time of day", () => {
    const form = createForm(z.object({ when: z.date() }), {
      initialValues: { when: new Date(2020, 0, 1, 10, 30) },
    });
    const { container } = render(<DateField form={form} path="when" />);
    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "0050-06-15" } });
    const stored = form.getState().values.when;
    expect(stored.getFullYear()).toBe(50);
    expect([stored.getMonth(), stored.getDate()]).toEqual([5, 15]);
    expect([stored.getHours(), stored.getMinutes()]).toEqual([10, 30]);
    expect(input.value).toBe("0050-06-15");
  });
});

describe("useFieldArray over an array at the root of the form", () => {
  const row = z.object({ name: z.string(), members: z.array(z.string()) });
  const make = () =>
    createForm(z.array(row), {
      initialValues: [
        { name: "a", members: ["a1", "a2"] },
        { name: "b", members: ["b1"] },
        { name: "c", members: ["c1"] },
      ],
    });

  // Row paths were built as `${path}.${index}`, which is ".0" at the root:
  // a path the core refuses, so the update was dropped with a warning.
  it("update() writes the row", () => {
    const form = make();
    const { result } = renderHook(() => useFieldArray(form, () => ""));
    act(() => {
      result.current.update(0, { name: "changed", members: [] });
    });
    expect(form.getState().values[0]).toEqual({ name: "changed", members: [] });
  });

  // The same "." prefix matched no nested entry, so the ids of a row's
  // inner array stayed at the index the row had left.
  it("a nested array's row ids follow their row through a move", () => {
    const form = make();
    const { result } = renderHook(() => ({
      rows: useFieldArray(form, () => ""),
      first: useFieldArray(form, () => "0.members"),
      last: useFieldArray(form, () => "2.members"),
    }));
    const before = result.current.first.fields.map((field) => field.id);
    expect(before).toHaveLength(2);
    act(() => {
      result.current.rows.move(0, 2);
    });
    expect(form.getState().values[2]?.name).toBe("a");
    expect(result.current.last.fields.map((field) => field.id)).toEqual(before);
  });
});

describe("useFieldArray after an op the core skips", () => {
  const schema = z.object({ tags: z.array(z.string()).min(1, "need one") });

  // Every op revalidated the array, skipped or not, so a click that did
  // nothing put up the array's own error.
  it("does not revalidate, so no error appears for a click that did nothing", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const form = createForm(schema, {
      initialValues: { tags: [] },
      mode: "onChange",
    });
    const { result } = renderHook(() => useFieldArray(form, "tags"));
    act(() => {
      result.current.remove(0);
      result.current.insert(5, "x");
      result.current.move(0, 1);
      result.current.swap(0, 1);
    });
    expect(form.getState().errors).toEqual({});
  });

  it("still revalidates after an op that happened", () => {
    const form = createForm(schema, {
      initialValues: { tags: ["only"] },
      mode: "onChange",
    });
    const { result } = renderHook(() => useFieldArray(form, "tags"));
    act(() => {
      result.current.remove(0);
    });
    expect(form.getState().errors).toEqual({ tags: ["need one"] });
  });
});

describe("the variant hooks over a union at the root of the form", () => {
  const schema = z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("signal"),
      code: z.string(),
      lights: z.array(z.string()),
    }),
    z.object({ kind: z.literal("none") }),
  ]);
  const make = () =>
    createForm(schema, {
      initialValues: { kind: "signal", code: "x", lights: ["red"] },
    });

  // The typed overloads offer no "" union path, so this is the structural
  // one, as a schema-less or widened form reaches it. The path was built as
  // `${unionPath}.${field}`: ".code", which read undefined and wrote the
  // value under a "" key that validation then stripped without a word.
  it("useVariantField reads and writes the field itself", () => {
    const form = make();
    const loose: FieldFormApi = form;
    const { result } = renderHook(() =>
      useVariantField<string>(loose, "", "code"),
    );
    expect(result.current.path).toBe("code");
    expect(result.current.value).toBe("x");
    act(() => {
      result.current.setValue("y");
    });
    expect(form.getState().values).toEqual({
      kind: "signal",
      code: "y",
      lights: ["red"],
    });
  });

  it("useVariantFieldArray binds the array itself", () => {
    const form = make();
    const { result } = renderHook(() =>
      useVariantFieldArray<string>(form as never, "", "lights"),
    );
    expect(result.current.fields.map((field) => field.value)).toEqual(["red"]);
    act(() => {
      result.current.push("green");
    });
    expect(form.getState().values).toEqual({
      kind: "signal",
      code: "x",
      lights: ["red", "green"],
    });
  });
});

describe("the focus helpers and a control the page hides", () => {
  // Only type="hidden" was read as unfocusable, so a named control kept in
  // the DOM under the `hidden` attribute claimed the path, took no focus,
  // and the visible id={path} control was never tried.
  it("fall back to the id for a named control under the hidden attribute", () => {
    render(
      <div>
        <input hidden name="region" />
        <button id="region">Pick a region</button>
      </div>,
    );
    expect(focusFirstError({ region: ["required"] })).toBe(true);
    expect(document.activeElement).toBe(screen.getByText("Pick a region"));
  });

  it("fall back to the id for a named control inside a hidden ancestor", () => {
    render(
      <div>
        <div hidden>
          <input name="region" />
        </div>
        <button id="region">Pick a region</button>
      </div>,
    );
    expect(focusField("region")).toBe(true);
    expect(document.activeElement).toBe(screen.getByText("Pick a region"));
  });

  // The id query's element type is a cast. An element in a foreign
  // namespace is a bare Element here, with no focus() to call.
  it("answer false, without throwing, for an id on an element that cannot focus", () => {
    const foreign = document.createElementNS("urn:x-custom", "thing");
    foreign.setAttribute("id", "expr");
    document.body.appendChild(foreign);
    expect(focusFirstError({ expr: ["bad"] })).toBe(false);
    expect(focusField("expr")).toBe(false);
    foreign.remove();
  });
});

describe("FormstandDevtools", () => {
  // preview() called toISOString on every Date, which throws on an invalid
  // one: the panel, and the tree around it, went down with it.
  it("shows an invalid Date as text", () => {
    const form = createForm(z.object({ when: z.date() }), {
      initialValues: { when: new Date("not a date") },
    });
    render(<FormstandDevtools form={form} defaultOpen />);
    expect(screen.getAllByText(/Invalid Date/).length).toBeGreaterThan(0);
  });

  // The panel's subscription left initialValues out, so a rebase onto the
  // values the form already holds changed nothing it listened to.
  it("stops showing dirty after adoptValues() of the values already held", () => {
    const form = createForm(z.object({ name: z.string() }), {
      initialValues: { name: "ada" },
    });
    render(<FormstandDevtools form={form} defaultOpen />);
    act(() => {
      form.setValue("name", "grace");
    });
    expect(screen.queryAllByText(/dirty/).length).toBeGreaterThan(0);
    act(() => {
      form.adoptValues(form.getState().values);
    });
    expect(form.dirtyFields()).toEqual([]);
    expect(screen.queryAllByText(/dirty/)).toEqual([]);
  });
});

describe("leafPaths", () => {
  // "Not an array and not a Date" let every other object through as a
  // container to walk, key by key.
  it("reads a typed array and a class instance as one leaf each", () => {
    const price = Object.assign(Object.create({ kind: "instance" }) as object, {
      amount: 1,
      currency: "EUR",
    });
    expect(leafPaths({ bytes: new Uint8Array(1000), price })).toEqual([
      "bytes",
      "price",
    ]);
  });

  // No guard against a value that holds itself: the walk ran out of stack.
  it("stops where a value comes round again", () => {
    const node: Record<string, unknown> = { name: "root" };
    const values = { node: Object.assign(node, { self: node }) };
    expect(leafPaths(values)).toEqual(["node.name", "node.self"]);
  });
});
