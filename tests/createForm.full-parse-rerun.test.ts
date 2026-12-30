import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createForm } from "../src/core/createForm";

// A field pass that has to parse the whole form (a root refine) used to drop
// its verdict when any other field changed in flight, and nothing asked again.

// One hand-opened gate per call of the async rule, so a test decides what
// happens between two runs. The array is the one mutable slot, as in the
// other race tests: a promise's resolver only exists inside its executor.
const gatedCheck = () => {
  const resolvers: (() => void)[] = [];
  const check = vi.fn(
    (value: string) =>
      new Promise<boolean>((resolve) => {
        resolvers.push(() => resolve(value !== "taken"));
      }),
  );
  const open = async (call: number): Promise<void> => {
    await vi.waitFor(() => expect(resolvers.length).toBeGreaterThan(call));
    resolvers[call]?.();
  };
  return { check, open };
};

const signup = () => {
  const { check, open } = gatedCheck();
  const schema = z
    .object({
      username: z.string().refine(check, "taken"),
      email: z.string(),
      password: z.string(),
      confirm: z.string(),
    })
    .refine((v) => v.password === v.confirm, {
      path: ["confirm"],
      message: "mismatch",
    });
  const form = createForm(schema, {
    initialValues: { username: "taken", email: "", password: "", confirm: "" },
  });
  return { form, check, open };
};

describe("a full-parse field pass when another field changes in flight", () => {
  it("lands the verdict from a rerun on the live values", async () => {
    const { form, check, open } = signup();
    const pending = form.validateFieldAsync("username");
    form.setValue("email", "a");
    await open(0);
    await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(2));
    expect(form.getState().isValidating["username"]).toBe(true);
    await open(1);
    expect(await pending).toEqual({ kind: "invalid", errors: ["taken"] });
    expect(form.getState().errors).toEqual({ username: ["taken"] });
    expect(form.getState().isValidating).toEqual({});
  });

  it("does the same for the batch pass, scoped to its paths", async () => {
    const { form, check, open } = signup();
    const pending = form.validateFieldsAsync(["username", "email"]);
    form.setValue("password", "x");
    await open(0);
    await open(1);
    expect(await pending).toEqual({
      kind: "invalid",
      errors: { username: ["taken"] },
    });
    // confirm now mismatches, but no one asked about it.
    expect(form.getState().errors).toEqual({ username: ["taken"] });
    expect(form.getState().isValidating).toEqual({});
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("leaves a batch path that itself changed to its own trigger", async () => {
    const { form, open } = signup();
    const pending = form.validateFieldsAsync(["username", "confirm"]);
    form.setValue("confirm", "x");
    await open(0);
    await open(1);
    await pending;
    expect(form.getState().errors).toEqual({ username: ["taken"] });
    expect(form.getState().isValidating).toEqual({});
  });

  it("does not rerun when the field itself changed", async () => {
    const { form, check, open } = signup();
    const pending = form.validateFieldAsync("username");
    form.setValue("username", "free");
    await open(0);
    await pending;
    expect(check).toHaveBeenCalledTimes(1);
    expect(form.getState().errors).toEqual({});
    expect(form.getState().isValidating).toEqual({});
  });

  it("does not rerun, or land, after a reset", async () => {
    const { form, check, open } = signup();
    const pending = form.validateFieldAsync("username");
    form.setValue("email", "a");
    form.reset();
    await open(0);
    await pending;
    expect(check).toHaveBeenCalledTimes(1);
    expect(form.getState().errors).toEqual({});
  });

  it("does not rerun for a pass a newer one replaced", async () => {
    const { form, check, open } = signup();
    const first = form.validateFieldAsync("username");
    form.setValue("email", "a");
    const second = form.validateFieldAsync("username");
    await open(0);
    await first;
    await open(1);
    await second;
    expect(check).toHaveBeenCalledTimes(2);
    expect(form.getState().errors).toEqual({ username: ["taken"] });
  });

  it("releases the flag when a rerun rejects", async () => {
    const calls = vi
      .fn<() => Promise<boolean>>()
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(new Error("offline"));
    const form = createForm(
      z
        .object({ a: z.string().refine(() => calls()), b: z.string() })
        .refine(() => true),
      { initialValues: { a: "", b: "" } },
    );
    const pending = form.validateFieldAsync("a");
    form.setValue("b", "x");
    await expect(pending).rejects.toThrow("offline");
    expect(form.getState().isValidating).toEqual({});
  });

  it("settles even when the values never stop changing", async () => {
    const tick = { current: () => {} };
    const check = vi.fn(async () => {
      tick.current();
      return false;
    });
    const form = createForm(
      z
        .object({ a: z.string().refine(check, "no"), n: z.number() })
        .refine(() => true),
      { initialValues: { a: "", n: 0 } },
    );
    tick.current = () => form.setValue("n", form.getState().values.n + 1);
    expect((await form.validateFieldAsync("a")).kind).toBe("invalid");
    expect(check).toHaveBeenCalledTimes(11);
    expect(form.getState().errors).toEqual({});
    expect(form.getState().isValidating).toEqual({});
  });
});
