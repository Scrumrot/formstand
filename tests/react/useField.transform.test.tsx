import { cleanup, fireEvent, render, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createForm } from "../../src/core/createForm";
import { persistForm } from "../../src/core/persist";
import {
  emptyValueForSchema,
  isClearableSchema,
} from "../../src/core/validation";
import { NumberField, TextField } from "../../src/react/fields";
import { useField } from "../../src/react/useField";

// Regression pin: a field's blank was read off its outermost wrapper, so a
// nullable or optional field with a .transform() or .pipe() after it looked
// required. Clearing its number wrote undefined, which the schema refuses and
// nothing in the control could undo, and clearing its text left "" where the
// schema takes null.

afterEach(cleanup);

const blankOf = (
  schema: z.ZodType,
): Readonly<{ empty: null | undefined; clearable: boolean }> => ({
  empty: emptyValueForSchema(schema),
  clearable: isClearableSchema(schema),
});

describe("the blank of a schema behind a wrapper", () => {
  it.each([
    ["transform", z.string().nullable().transform((s) => s ?? "")],
    ["two transforms", z.string().nullable().transform((s) => s ?? "").transform((s) => s.length)],
    ["pipe", z.string().nullable().pipe(z.string().nullable())],
    ["readonly", z.string().nullable().readonly()],
    ["catch", z.string().nullable().catch(null)],
  ])("is the null its input takes, under %s", (_, schema) => {
    expect(blankOf(schema)).toEqual({ empty: null, clearable: true });
    expect(schema.safeParse(null).success).toBe(true);
  });

  it.each([
    ["optional", z.string().optional().transform((s) => s ?? "")],
    ["defaulted", z.string().default("x").transform((s) => s.length)],
    ["nullable and optional", z.string().nullable().optional().transform((s) => s ?? "")],
    ["optional inside, nullable outside", z.string().optional().transform((s) => s ?? "").nullable()],
  ])("is undefined where its input is %s", (_, schema) => {
    expect(blankOf(schema)).toEqual({ empty: undefined, clearable: true });
    expect(schema.safeParse(undefined).success).toBe(true);
  });

  it("is still none for a required input, whatever comes out of it", () => {
    expect(blankOf(z.string().transform((s) => s.trim())).clearable).toBe(false);
    // The wrapper on the far side of the pipe says nothing of what goes in.
    expect(blankOf(z.string().pipe(z.any().nullable())).clearable).toBe(false);
  });

  it("is not looked for behind a preprocess, whose function meets the value first", () => {
    const schema = z.preprocess((s) => (s as string).trim(), z.string().optional());
    expect(blankOf(schema).clearable).toBe(false);
  });
});

describe("clearing a control over a transformed field", () => {
  const schema = z.object({
    qty: z.number().nullable().transform((n) => n ?? 0),
    note: z.string().nullable().transform((s) => s?.trim() ?? null),
  });
  const formOf = () =>
    createForm(schema, { initialValues: { qty: 5, note: "hi" } });

  it("writes the null the schema takes, for a number and for text", () => {
    const form = formOf();
    const { container } = render(
      <>
        <NumberField form={form} path="qty" />
        <TextField form={form} path="note" />
      </>,
    );
    const [qty, note] = [...container.querySelectorAll("input")];
    fireEvent.change(qty as HTMLInputElement, { target: { value: "" } });
    fireEvent.change(note as HTMLInputElement, { target: { value: "" } });
    expect(form.getState().values).toEqual({ qty: null, note: null });
    expect(schema.safeParse(form.getState().values).success).toBe(true);
  });

  it("is what useField says, for a control of one's own", () => {
    const { result } = renderHook(() => useField(formOf(), "qty"));
    expect(result.current.emptyValue).toBeNull();
    expect(result.current.clearable).toBe(true);
  });
});

describe("a draft saved after a transformed field was cleared", () => {
  it("comes back cleared, and not with the initial value in the gap", () => {
    const form = createForm(
      z.object({
        title: z.string(),
        nickname: z.string().optional().transform((s) => s ?? ""),
      }),
      { initialValues: { title: "", nickname: "Ada" } },
    );
    // JSON has no undefined, so the cleared key is simply not in the draft.
    const draft = JSON.stringify({ title: "x", nickname: undefined });
    persistForm(form, {
      key: "draft",
      storage: {
        getItem: () => draft,
        setItem: () => undefined,
        removeItem: () => undefined,
      },
    });
    expect(form.getState().values).toEqual({ title: "x" });
  });
});
