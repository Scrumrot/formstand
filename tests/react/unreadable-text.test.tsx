import { act, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, StrictMode, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { type CreateFormOptions, createForm } from "../../src/core/createForm";
import { NumberField } from "../../src/react/fields";
import { type FieldFormApi, useField } from "../../src/react/useField";
import { useFieldArray } from "../../src/react/useFieldArray";
import { type MaskedParse, useMaskedInput } from "../../src/react/useMaskedInput";

// Text an input shows but cannot read as a value ("24O0" with a letter O).
// Enter used to submit the last good value from behind it, and blur wiped it
// without a word.

const priced = z.object({
  amount: z.number({ error: "enter a number" }).min(1),
  note: z.string(),
});

const setup = (
  options: Partial<CreateFormOptions<typeof priced>> = {},
  wrap: (children: ReactNode) => ReactNode = (children) => children,
) => {
  const form = createForm(priced, {
    initialValues: { amount: 5, note: "" },
    ...options,
  });
  const onValid = vi.fn();
  render(
    wrap(
      <form onSubmit={form.handleSubmit(onValid)}>
        <NumberField form={form} path="amount" label="Amount" />
      </form>,
    ),
  );
  const input = screen.getByLabelText<HTMLInputElement>("Amount");
  const type = (value: string) => fireEvent.change(input, { target: { value } });
  const submit = async () => {
    await act(async () => {
      await form.handleSubmit(onValid)();
    });
  };
  return { form, onValid, input, type, submit };
};

describe("NumberField with text that is not a number", () => {
  it("refuses to submit the value behind the text", async () => {
    const { form, onValid, input, type, submit } = setup();
    type("24O0");
    await submit();
    expect(onValid).not.toHaveBeenCalled();
    expect(input.value).toBe("24O0");
    expect(screen.getByRole("alert").textContent).toBe("enter a number");
    expect(form.getState().values.amount).toBe(5);
  });

  it("keeps the text on blur and says what is wrong", () => {
    const { input, type } = setup();
    type("24O0");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.blur(input);
    expect(input.value).toBe("24O0");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toBe("enter a number");
  });

  it("judges it on blur in onChange mode too, not mid-keystroke", () => {
    const { input, type } = setup({ mode: "onChange" });
    type("-");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.blur(input);
    expect(screen.getByRole("alert").textContent).toBe("enter a number");
  });

  it("stays quiet on blur in onSubmit mode, and still blocks submit", async () => {
    const { onValid, input, type, submit } = setup({ mode: "onSubmit" });
    type("x");
    fireEvent.blur(input);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(input.value).toBe("x");
    await submit();
    expect(onValid).not.toHaveBeenCalled();
  });

  it("releases the text and its error once it reads, the old value included", async () => {
    const { form, onValid, input, type, submit } = setup();
    type("5x");
    fireEvent.blur(input);
    type("5");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(form.getState().unreadable).toEqual({});
    await submit();
    expect(onValid).toHaveBeenCalledWith({ amount: 5, note: "" });
  });

  it("clears through reset even though the value never moved", () => {
    const { form, input, type } = setup();
    type("24O0");
    fireEvent.blur(input);
    act(() => form.reset());
    expect(input.value).toBe("5");
    expect(screen.queryByRole("alert")).toBeNull();
    type("24O0");
    fireEvent.blur(input);
    act(() => form.reset(undefined, { keepErrors: true }));
    expect(input.value).toBe("5");
    expect(form.getState().errors).toEqual({});
  });

  it("yields to an external write", () => {
    const { form, input, type } = setup();
    type("24O0");
    act(() => form.setValue("amount", 7));
    expect(input.value).toBe("7");
    expect(form.getState().unreadable).toEqual({});
  });

  it("survives a write to another field", () => {
    const { form, input, type } = setup();
    type("24O0");
    act(() => form.setValue("note", "hi"));
    act(() => form.setValues({ amount: 5, note: "bye" }));
    expect(input.value).toBe("24O0");
  });

  it("works under StrictMode's double effects", async () => {
    const { onValid, type, submit } = setup({}, (children) => (
      <StrictMode>{children}</StrictMode>
    ));
    type("24O0");
    await submit();
    expect(onValid).not.toHaveBeenCalled();
  });

  it("takes invalidMessage over the schema's words", () => {
    const form = createForm(priced, { initialValues: { amount: 5, note: "" } });
    render(
      <NumberField form={form} path="amount" label="A" invalidMessage="digits only" />,
    );
    const input = screen.getByLabelText("A");
    fireEvent.change(input, { target: { value: "x" } });
    fireEvent.blur(input);
    expect(screen.getByRole("alert").textContent).toBe("digits only");
  });

  it("stops blocking when the input goes away", async () => {
    const form = createForm(priced, { initialValues: { amount: 5, note: "" } });
    const Page = () => {
      const [open, setOpen] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setOpen(false)}>
            close
          </button>
          {open ? <NumberField form={form} path="amount" label="A" /> : null}
        </>
      );
    };
    render(<Page />);
    fireEvent.change(screen.getByLabelText("A"), { target: { value: "x" } });
    fireEvent.blur(screen.getByLabelText("A"));
    fireEvent.click(screen.getByText("close"));
    expect(form.getState().errors).toEqual({});
    expect((await form.submit(() => undefined)).kind).toBe("valid");
  });

  it("keeps the old local behaviour on a form without setUnreadable", () => {
    const form = createForm(priced, { initialValues: { amount: 5, note: "" } });
        const bare: FieldFormApi = {
      store: form.store,
      setValue: (path, value) => form.setValue(path as "amount", value as number),
      setTouched: (path, touched) => form.setTouched(path as "amount", touched),
      setError: (path, errors) => form.setError(path as "amount", errors),
      clearErrors: (path) => form.clearErrors(path as "amount"),
      validateField: (path) => form.validateField(path as "amount"),
      validateFieldAsync: (path) => form.validateFieldAsync(path as "amount"),
    };
    render(<NumberField form={bare} path="amount" label="A" />);
    const input = screen.getByLabelText<HTMLInputElement>("A");
    fireEvent.change(input, { target: { value: "x" } });
    expect(input.value).toBe("x");
    fireEvent.blur(input);
    expect(input.value).toBe("5");
  });
});

describe("unreadable text in array rows", () => {
  const rows = z.object({ rows: z.array(z.object({ n: z.number("a number") })) });
  const setupRows = () => {
    const form = createForm(rows, {
      initialValues: { rows: [{ n: 1 }, { n: 2 }, { n: 3 }] },
    });
    const Rows = () => {
      const { fields } = useFieldArray(form, "rows");
      return fields.map(({ id }, index) => (
        <NumberField key={id} form={form} path={`rows.${index}.n`} label={`r${index}`} />
      ));
    };
    render(<Rows />);
    const at = (i: number) => screen.getByLabelText<HTMLInputElement>(`r${i}`);
    return { form, at };
  };

  it("follows its row, and a removed neighbour does not release it", async () => {
    const { form, at } = setupRows();
    fireEvent.change(at(1), { target: { value: "1x" } });
    fireEvent.change(at(2), { target: { value: "2x" } });
    fireEvent.blur(at(2));
    act(() => form.arrayRemove("rows", 1));
    expect(at(1).value).toBe("2x");
    expect(Object.keys(form.getState().unreadable ?? {})).toEqual(["rows.1.n"]);
    expect(form.getState().errors).toEqual({ "rows.1.n": ["a number"] });
    expect((await form.submit(() => undefined)).kind).toBe("invalid");
  });
});

describe("useMaskedInput with an incomplete entry", () => {
  const parse = (text: string): MaskedParse<string> => {
    const digits = text.replace(/\D/g, "");
    if (text.trim() === "") return { kind: "empty" };
    return digits.length === 10
      ? { kind: "value", value: digits }
      : { kind: "invalid" };
  };

  it("refuses to submit an optional field as missing", async () => {
    const form = createForm(
      z.object({ phone: z.string().length(10, "ten digits").optional() }),
      { initialValues: {} },
    );
    const Phone = () => {
      const phone = useField(form, "phone");
      const input = useMaskedInput(phone, { parse, format: (d) => d });
      return <input aria-label="phone" {...input} />;
    };
    render(<Phone />);
    const input = screen.getByLabelText<HTMLInputElement>("phone");
    fireEvent.change(input, { target: { value: "937-555-010" } });
    const onValid = vi.fn();
    await act(async () => {
      await form.submit(onValid);
    });
    expect(onValid).not.toHaveBeenCalled();
    expect(form.getState().errors).toEqual({ phone: ["ten digits"] });
    fireEvent.blur(input);
    expect(input.value).toBe("937-555-010");
    fireEvent.change(input, { target: { value: "" } });
    expect((await form.submit(onValid)).kind).toBe("valid");
  });
});

describe("setUnreadable and the validation passes", () => {
  const build = (asyncRule: boolean) =>
    createForm(
      z.object({
        a: z.number("a number"),
        b: z.string().refine(asyncRule ? async () => true : () => true),
      }),
      { initialValues: { a: 1, b: "" } },
    );

  it("is reported by every pass, scoped to the paths asked about", async () => {
    const form = build(false);
    form.setUnreadable("a", { text: "x" });
    const errors = { a: ["a number"] };
    expect(form.validate()).toEqual({ kind: "invalid", errors });
    expect(form.validateField("a")).toEqual({ kind: "invalid", errors: ["a number"] });
    expect(form.validateField("b")).toEqual({ kind: "valid" });
    expect(form.validateFields(["a", "b"])).toEqual({ kind: "invalid", errors });
    expect(form.validateFields(["b"])).toEqual({ kind: "valid" });
  });

  it("is reported by the async passes", async () => {
    const form = build(true);
    form.setUnreadable("a", { text: "x" });
    const errors = { a: ["a number"] };
    expect(await form.validateAsync()).toEqual({ kind: "invalid", errors });
    expect(await form.validateFieldAsync("a")).toEqual({
      kind: "invalid",
      errors: ["a number"],
    });
    expect(await form.validateFieldsAsync(["a", "b"])).toEqual({
      kind: "invalid",
      errors,
    });
    expect(await form.validateFieldsAsync(["b"])).toEqual({ kind: "valid" });
  });

  it("falls back to zod's generic words when the schema has none", () => {
    const form = createForm(z.object({ s: z.string() }), {
      initialValues: { s: "" },
    });
    form.setUnreadable("s", { text: "half a" });
    form.validate();
    expect(form.getState().errors).toEqual({ s: ["Invalid input"] });
  });

  it("releasing keeps an error the schema raised at the path", () => {
    const form = createForm(z.object({ n: z.number().min(9, "too small") }), {
      initialValues: { n: 5 },
    });
    form.validate();
    const release = form.setUnreadable("n", { text: "5x" });
    release();
    expect(form.getState().errors).toEqual({ n: ["too small"] });
  });
});
