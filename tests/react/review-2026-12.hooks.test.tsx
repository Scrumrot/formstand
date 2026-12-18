import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createForm } from "../../src/core/createForm";
import { useField } from "../../src/react/useField";
import { useForm } from "../../src/react/useForm";
import { useFormSteps } from "../../src/react/useFormSteps";

// Regression pins for the December 2026 edge-case review, hooks half.

describe("a debounced validation waiting when the form is rebased", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const schema = z.object({
    username: z.string().min(3, "too short"),
    bio: z.string(),
  });

  const mount = () =>
    renderHook(() => {
      const form = useForm(schema, {
        initialValues: { username: "", bio: "" },
        mode: "onChange",
      });
      return {
        form,
        username: useField(form, "username", { debounceMs: 300 }),
      };
    });

  const fire = async (): Promise<void> => {
    await act(async () => {
      vi.advanceTimersByTime(400);
      await vi.runAllTimersAsync();
    });
  };

  // The timer judged a rebase from the state it found when it fired. Each
  // of these leaves a state that does not look rebased by then, and the
  // timer committed an error onto the form the rebase had just cleaned.
  it("is dropped by adoptValues() of the values the form already holds", async () => {
    const { result } = mount();
    act(() => {
      result.current.username.setValue("no");
    });
    act(() => {
      // The save-then-rebase recipe: the values reference does not move.
      result.current.form.adoptValues(result.current.form.getState().values);
    });
    await fire();
    expect(result.current.form.getState().errors).toEqual({});
  });

  it("is dropped by reset(next) followed by an edit to another field", async () => {
    const { result } = mount();
    act(() => {
      result.current.username.setValue("no");
    });
    act(() => {
      result.current.form.reset({ username: "no", bio: "" });
      result.current.form.setValue("bio", "hello");
    });
    await fire();
    expect(result.current.form.getState().errors).toEqual({});
  });

  it("is dropped by a bare reset() followed by an edit to another field", async () => {
    const { result } = mount();
    act(() => {
      result.current.username.setValue("a");
    });
    act(() => {
      result.current.username.setValue("");
    });
    act(() => {
      result.current.form.reset();
      result.current.form.setValue("bio", "hello");
    });
    await fire();
    expect(result.current.form.getState().errors).toEqual({});
  });

  it("still runs when another field is edited and nothing was rebased", async () => {
    const { result } = mount();
    act(() => {
      result.current.username.setValue("no");
    });
    act(() => {
      result.current.form.setValue("bio", "hello");
    });
    await fire();
    expect(result.current.form.getState().errors).toEqual({
      username: ["too short"],
    });
  });
});

describe("useFormSteps when the user navigates during a forward goTo()", () => {
  const STEPS = [
    { fields: ["a"] },
    { fields: ["b"] },
    { fields: ["c"] },
    { fields: ["d"] },
  ] as const;

  // Step b's rule waits on a promise the test opens by hand.
  const make = (c: string) => {
    // The holder is the one mutable slot: a promise's resolver only exists
    // inside its executor.
    const holder: { resolve: () => void } = { resolve: () => undefined };
    const promise = new Promise<void>((resolve) => {
      holder.resolve = resolve;
    });
    const schema = z.object({
      a: z.string(),
      b: z.string().refine(async () => {
        await promise;
        return true;
      }),
      c: z.string().min(1, "c required"),
      d: z.string(),
    });
    const form = createForm(schema, {
      initialValues: { a: "1", b: "2", c, d: "4" },
    });
    return { form, open: () => holder.resolve() };
  };

  // The walk only compared positions once it was over, so after back() it
  // went on to validate the steps ahead: their errors were written and
  // their fields marked touched while the user sat on a step behind them.
  it("stops validating once back() is pressed", async () => {
    const { form, open } = make("");
    const { result } = renderHook(() => useFormSteps(form, STEPS));
    await act(() => result.current.goTo(1));
    const wizard = result.current;
    const landed = await act(async () => {
      const pending = wizard.goTo(3);
      wizard.back();
      open();
      return pending;
    });
    expect(landed).toBe(0);
    expect(result.current.step).toBe(0);
    expect(form.getState().errors).toEqual({});
    expect(form.getState().touched).toEqual({});
  });

  // Back and then forward again lands on the index the old goTo() started
  // from, so "is the step still the one I started on" said yes and the old
  // call took the wizard on to its own target.
  it("does not carry an older goTo() through after back and forward again", async () => {
    const { form, open } = make("3");
    const { result } = renderHook(() => useFormSteps(form, STEPS));
    await act(() => result.current.goTo(1));
    const wizard = result.current;
    const landed = await act(async () => {
      const pending = wizard.goTo(3);
      wizard.back();
      await wizard.goTo(1);
      open();
      return pending;
    });
    expect(landed).toBe(1);
    expect(result.current.step).toBe(1);
  });
});
