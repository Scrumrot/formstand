// Walking a values object into the list of paths the panel shows.

// Only a plain object is a container to recurse into, by the core's own
// test (the prototype, not a list of exceptions). A Date is a leaf: useField
// binds the Date itself. So is a typed array or a class instance, which a
// test for "not an array, not a Date" walked key by key: ten thousand rows
// for a ten-kilobyte Uint8Array.
//
// Spelled out here rather than imported from core/equality: a module the
// panel shares with the main entry becomes a chunk both pay for (see
// scripts/check-bundle-size.mjs), and this is three lines.
const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

// The addressable leaf paths of a values object, in declaration order.
// Arrays contribute one path per ROW rather than one for the array, because
// that is what a field binds to; the array's own path still shows up in the
// panel via the error map, which is where `z.array().min(1)` lands.
//
// An empty object or array is itself a leaf here. It has no children to
// describe, and dropping it would hide a field that exists in the schema.
export const leafPaths = (value: unknown, base = ""): readonly string[] =>
  walkLeaves(value, base, []);

// `ancestors` are the containers on the way down to `value`. A value that
// holds itself (a z.any() slot with a parent pointer) is a leaf where it
// comes round again; without the check the walk ran out of stack.
const walkLeaves = (
  value: unknown,
  base: string,
  ancestors: readonly unknown[],
): readonly string[] => {
  const join = (key: string | number): string =>
    base === "" ? String(key) : `${base}.${String(key)}`;

  if (ancestors.includes(value)) return [base];
  const within = [...ancestors, value];
  if (Array.isArray(value)) {
    return value.length === 0
      ? [base]
      : value.flatMap((item, index) => walkLeaves(item, join(index), within));
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value);
    return keys.length === 0
      ? [base]
      : keys.flatMap((key) => walkLeaves(value[key], join(key), within));
  }
  return [base];
};

// Error keys that no leaf path covers: the root "" key (a schema-wide
// refine), array-level messages keyed at the container, and server verdicts
// written at a path that holds no value yet. Without this the panel would
// silently drop exactly the errors that are hardest to debug.
export const unmatchedErrorKeys = (
  errorKeys: readonly string[],
  leaves: readonly string[],
): readonly string[] => {
  const covered = new Set(leaves);
  return errorKeys.filter((key) => !covered.has(key));
};
