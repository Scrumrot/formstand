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

  // The blank arrives at the far side unchanged and is refused there.
  it.each([
    ["nullable", z.string().nullable().pipe(z.string().min(1, "Required"))],
    ["optional", z.string().optional().pipe(z.string().min(1, "Required"))],
    ["nullable, piped on to a transform", z.string().nullable().pipe(z.string().transform((s) => s.length))],
  ])("is not accepted by a pipe whose far side refuses it: %s", (_, schema) => {
    expect(blankOf(schema).clearable).toBe(false);
    expect(schema.safeParse(emptyValueForSchema(schema)).success).toBe(false);
  });

  it.each([
    ["transform", z.string().nullable().transform((s) => s ?? "").pipe(z.string())],
    ["codec", z.codec(z.string().nullable(), z.string(), { decode: (s) => s ?? "", encode: (s) => s })],
    ["default", z.string().default("x").pipe(z.string())],
  ])("is accepted where a %s replaces it before the far side", (_, schema) => {
    expect(blankOf(schema).clearable).toBe(true);
    expect(schema.safeParse(emptyValueForSchema(schema)).success).toBe(true);
  });

  it("is not looked for behind a preprocess, whose function meets the value first", () => {
    const schema = z.preprocess((s) => (s as string).trim(), z.string().optional());
    expect(blankOf(schema).clearable).toBe(false);
  });

  // Which blank is a different question from whether text may be traded for
  // one: a control that has no text to keep writes it whatever the answer.
  const handedOn = (value: unknown): unknown => (value === "" ? null : value);

  it.each([
    ["nullable", z.preprocess(handedOn, z.number().nullable()), null],
    ["nullable, then transformed", z.preprocess(handedOn, z.number().nullable().transform((n) => n ?? 0)), null],
    ["nullable, inside a preprocess inside another", z.preprocess(handedOn, z.preprocess(handedOn, z.number().nullable())), null],
    ["a preprocess that is itself nullable", z.preprocess(handedOn, z.number()).nullable(), null],
    ["optional", z.preprocess(handedOn, z.number().optional()), undefined],
    ["nullable and optional", z.preprocess(handedOn, z.number().nullish()), undefined],
    ["required", z.preprocess(handedOn, z.number()), undefined],
  ])("is the one the schema behind a preprocess states: %s", (_, schema, empty) => {
    expect(emptyValueForSchema(schema)).toBe(empty);
  });

  it("is one the schema takes, behind a preprocess that hands it on", () => {
    const nullable = z.preprocess(handedOn, z.number().nullable());
    const optional = z.preprocess(handedOn, z.number().optional());
    expect(nullable.safeParse(emptyValueForSchema(nullable)).success).toBe(true);
    expect(optional.safeParse(emptyValueForSchema(optional)).success).toBe(true);
    // What it was given before: the fallback, which a nullable schema refuses.
    expect(nullable.safeParse(undefined).success).toBe(false);
  });

  it("leaves text behind a preprocess as it is typed, nullable or not", () => {
    expect(blankOf(z.preprocess(handedOn, z.string().nullable()))).toEqual({
      empty: null,
      clearable: false,
    });
  });
});

describe("clearing a control over a preprocessed field", () => {
  const schema = z.object({
    qty: z.preprocess((v) => v, z.number().nullable()),
    note: z.preprocess((v) => (v === "" ? null : v), z.string().nullable()),
  });

  it("writes the null a number's schema takes, and keeps the text its function was written for", () => {
    const form = createForm(schema, { initialValues: { qty: 5, note: "hi" } });
    // A preprocess takes `unknown`, so the typed paths have no number or text
    // field to offer here and the names are given past them, as an app with
    // such a schema has to.
    const { container } = render(
      <>
        <NumberField form={form} path={"qty" as never} />
        <TextField form={form} path={"note" as never} />
      </>,
    );
    const [qty, note] = [...container.querySelectorAll("input")];
    fireEvent.change(qty as HTMLInputElement, { target: { value: "" } });
    fireEvent.change(note as HTMLInputElement, { target: { value: "" } });
    // The number used to be undefined here, which this schema refuses.
    expect(form.getState().values).toEqual({ qty: null, note: "" });
    expect(schema.safeParse(form.getState().values)).toEqual({
      success: true,
      data: { qty: null, note: null },
    });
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

  it("keeps the author's message where the far side of a pipe is required", () => {
    const form = createForm(
      z.object({ name: z.string().nullable().pipe(z.string().min(1, "Required")) }),
      { initialValues: { name: "Ada" } },
    );
    const { container } = render(<TextField form={form} path="name" />);
    fireEvent.change(container.querySelector("input") as HTMLInputElement, {
      target: { value: "" },
    });
    form.validate();
    expect(form.getState().values).toEqual({ name: "" });
    expect(form.getState().errors).toEqual({ name: ["Required"] });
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
