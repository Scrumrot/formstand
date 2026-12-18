import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createForm } from "../src/core/createForm";
import { fillAndBlurField, fillField, fillFields } from "../src/testing";

// Regression pins for the December 2026 edge-case review, the half about
// work still in flight when something else clears the state it will write.

afterEach(() => {
  vi.restoreAllMocks();
});

// A promise a test opens by hand, to hold an async rule or a save in flight.
// The holder is the one mutable slot: a promise's resolver only exists
// inside its executor, and Promise.withResolvers is past this build's lib.
const gate = (): Readonly<{ opened: Promise<void>; open: () => void }> => {
  const holder: { resolve: () => void } = { resolve: () => undefined };
  const opened = new Promise<void>((resolve) => {
    holder.resolve = resolve;
  });
  return { opened, open: () => holder.resolve() };
};

// Long enough for a submit to get past its validation and into onValid.
const settle = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));

describe("reset() while a submit is still running", () => {
  const schema = z.object({ name: z.string() });

  // reset wrote a bare isSubmitting: false and left the running submit's
  // count alone, so the button came back enabled over a submit() that was
  // then skipped without a word.
  it("keeps isSubmitting true for as long as the next submit would be skipped", async () => {
    const form = createForm(schema, { initialValues: { name: "ada" } });
    const save = gate();
    const first = form.submit(() => save.opened);
    await settle();
    form.reset();
    expect(form.getState().isSubmitting).toBe(true);
    const ran = vi.fn();
    expect(await form.submit(ran)).toEqual({ kind: "skipped" });
    expect(ran).not.toHaveBeenCalled();

    save.open();
    await first;
    expect(form.getState().isSubmitting).toBe(false);
    expect((await form.submit(ran)).kind).toBe("valid");
  });

  // The running submit put back the flag it found when it started, a
  // setSubmitting(true) from before the reset, and nothing cleared it again.
  it("does not put back a setSubmitting(true) from before the reset", async () => {
    const form = createForm(schema, { initialValues: { name: "ada" } });
    form.setSubmitting(true);
    const save = gate();
    const first = form.submit(() => save.opened);
    await settle();
    form.reset();
    save.open();
    await first;
    expect(form.getState().isSubmitting).toBe(false);
  });

  it("still clears a flag set by hand when no submit is running", () => {
    const form = createForm(schema, { initialValues: { name: "ada" } });
    form.setSubmitting(true);
    form.reset();
    expect(form.getState().isSubmitting).toBe(false);
  });
});

describe("an array op while a row's async rule is in flight", () => {
  // The op drops the in-flight flags under the array, on the grounds that
  // their passes never commit. That stopped being true when a field pass
  // began to go stale only on a change to its own slot: the pass outlived
  // the op and wrote its error later, with the flag already down.
  const make = (items: readonly string[]) => {
    const lookup = gate();
    const schema = z.object({
      name: z.string().refine(async (v) => {
        await lookup.opened;
        return v !== "bad";
      }, "bad name"),
      items: z.array(
        z.string().refine(async (v) => {
          await lookup.opened;
          return v !== "bad";
        }, "bad row"),
      ),
    });
    const form = createForm(schema, {
      initialValues: { name: "bad", items: [...items] },
    });
    return { form, lookup };
  };

  it("does not commit after a push", async () => {
    const { form, lookup } = make(["bad"]);
    const pass = form.validateFieldAsync("items.0");
    form.arrayPush("items", "ok");
    expect(form.getState().isValidating).toEqual({});
    lookup.open();
    await pass;
    expect(form.getState().errors).toEqual({});
    expect(form.getState().isValidating).toEqual({});
  });

  it("does not commit a removed row's verdict onto the row now at its index", async () => {
    const { form, lookup } = make(["bad", "bad"]);
    const pass = form.validateFieldAsync("items.0");
    form.arrayRemove("items", 0);
    lookup.open();
    await pass;
    expect(form.getState().errors).toEqual({});
  });

  it("leaves a pass on a field outside the array to commit", async () => {
    const { form, lookup } = make(["ok"]);
    const pass = form.validateFieldAsync("name");
    form.arrayPush("items", "ok");
    expect(form.getState().isValidating).toEqual({ name: true });
    lookup.open();
    await pass;
    expect(form.getState().errors).toEqual({ name: ["bad name"] });
  });
});

describe("resetField() while that field's async rule is in flight", () => {
  // resetField clears the field's error and flag, and the pass wrote the
  // error straight back: it is not stale by its own lights when the field
  // already holds its initial value, or has no initial slot to return to.
  it("does not get its error back for a field that was already at its initial value", async () => {
    const lookup = gate();
    const schema = z.object({
      username: z.string().refine(async (v) => {
        await lookup.opened;
        return v !== "taken";
      }, "taken"),
    });
    const form = createForm(schema, { initialValues: { username: "taken" } });
    const pass = form.validateFieldAsync("username");
    form.resetField("username");
    expect(form.getState().isValidating).toEqual({});
    lookup.open();
    await pass;
    expect(form.getState().errors).toEqual({});
  });

  it("does not get its error back for an appended row", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const lookup = gate();
    const schema = z.object({
      items: z.array(
        z.string().refine(async (v) => {
          await lookup.opened;
          return v !== "bad";
        }, "bad row"),
      ),
    });
    const form = createForm(schema, { initialValues: { items: [] } });
    form.arrayPush("items", "bad");
    const pass = form.validateFieldAsync("items.0");
    form.resetField("items.0");
    lookup.open();
    await pass;
    expect(form.getState().errors).toEqual({});
    expect(form.getState().values).toEqual({ items: ["bad"] });
  });
});

describe("an array op whose write is refused", () => {
  // An array held inside a class instance is not rebuilt (setAtPath warns
  // and leaves it), but the op went on to re-key errors and touched to
  // where the rows would have gone.
  it("moves no error, no touched mark, and notifies nobody", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const holder = Object.assign(Object.create({ kind: "instance" }) as object, {
      items: ["a", "b"],
    });
    const form = createForm(z.object({ holder: z.any() }), {
      initialValues: { holder },
    });
    form.setError("holder.items.1" as never, "second row");
    form.setTouched("holder.items.1" as never, true);
    const before = form.getState();
    const seen = vi.fn();
    form.subscribe(seen);
    form.arrayRemove("holder.items" as never, 0);
    expect(form.getState().values).toBe(before.values);
    expect(form.getState().errors).toEqual({ "holder.items.1": ["second row"] });
    expect(form.getState().touched).toEqual({ "holder.items.1": true });
    expect(seen).not.toHaveBeenCalled();
  });
});

describe("formstand/testing over an async rule", () => {
  // Throws for one value only, after the scope has latched as async on a
  // benign one: a refinement that rejects on its very first run leaks a
  // rejection that is zod's own (see createForm.review-2026-11.test.ts).
  const schema = z.object({
    username: z.string().refine(async (v) => {
      await Promise.resolve();
      if (v === "boom") throw new Error("lookup failed");
      return v !== "taken";
    }, "taken"),
    email: z.string().refine(async (v) => {
      await Promise.resolve();
      return v.includes("@");
    }, "not an email"),
  });

  const latched = async (mode: "all" | "onChange") => {
    const form = createForm(schema, {
      initialValues: { username: "", email: "" },
      mode,
    });
    const first = fillField(form, "username", "ada");
    if (first?.kind === "pending") await first.promise;
    return form;
  };

  // Under mode "all" the fill and the blur each start a pass. The blur's is
  // handed back and the fill's was dropped with nothing attached, so a
  // refinement that threw in it failed the run as an unhandled rejection
  // although the test awaited everything it was given.
  it("fillAndBlurField leaves no rejection behind when both gates fire", async () => {
    const form = await latched("all");
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const result = fillAndBlurField(form, "username", "boom");
    expect(result?.kind).toBe("pending");
    await expect(
      result?.kind === "pending" ? result.promise : Promise.resolve(),
    ).rejects.toThrow("lookup failed");
    await new Promise((resolve) => setTimeout(resolve, 20));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  // fillFields returned nothing, so a test had no pass to await and could
  // only guess at a delay before reading the errors.
  it("fillFields hands back each entry's result, in order", async () => {
    const form = await latched("onChange");
    const results = fillFields(form, { username: "taken", email: "nope" });
    expect(results.map((result) => result?.kind)).toEqual(["pending", "pending"]);
    await Promise.all(
      results.map((result) =>
        result?.kind === "pending" ? result.promise : undefined,
      ),
    );
    expect(form.getState().errors).toEqual({
      username: ["taken"],
      email: ["not an email"],
    });
  });
});
