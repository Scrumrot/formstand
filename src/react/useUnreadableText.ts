import { useCallback, useEffect, useRef } from "react";
import type { UseFieldReturn } from "./useField";

// The bookkeeping useNumberInput and useMaskedInput share for text that does
// not read as a value. It lives in the FORM, not in the hook, because the
// form has to know: with the text in local state only, Enter submitted the
// old value from behind it, and blur wiped what the user had typed.

type UnreadableText = Readonly<{
  // The standing text, or undefined when the input reads fine.
  text: string | undefined;
  // Records text the input could not read. False when the form behind the
  // field has no place for it (a hand-rolled FieldFormApi): the caller keeps
  // the text itself then, as these hooks always did.
  hold: (text: string, message: string | undefined) => boolean;
  // The input reads again.
  release: () => void;
}>;

export const useUnreadableText = <TValue>(
  field: UseFieldReturn<TValue>,
): UnreadableText => {
  // Releases the entry this input recorded, wherever array ops moved it. An
  // input that goes away takes its text along, or a section the user closed
  // would block submit with nothing on screen to correct.
  const releaseMine = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      releaseMine.current?.();
      releaseMine.current = null;
    },
    [],
  );

  const { setUnreadable } = field;
  const hold = useCallback(
    (text: string, message: string | undefined): boolean => {
      if (setUnreadable === undefined) return false;
      releaseMine.current = setUnreadable(
        message === undefined ? { text } : { text, message },
      );
      return true;
    },
    [setUnreadable],
  );
  const release = useCallback(() => {
    releaseMine.current = null;
    setUnreadable?.(null);
  }, [setUnreadable]);

  return { text: field.unreadable?.text, hold, release };
};
