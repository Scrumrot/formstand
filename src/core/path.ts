import { isPlainObject } from "./equality";

export type PathSegment = string | number;

// What setAtPath creates at an ABSENT slot. The segment type alone cannot
// tell a z.record keyed by numeric strings from an array (both read
// "lookup.0"), so a caller that knows the schema hands in a resolver; it
// answers for the dotted prefix being created and returns null where it
// has no opinion, which falls back to the segment-type rule.
export type ContainerKind = "array" | "record";
export type ContainerKindAt = (prefix: string) => ContainerKind | null;

// Segment keys containing "." are not addressable (paths are split on dots);
// use nested objects or index-free keys instead.

// Writes above this index are refused — a typo'd path like "items.4294967296"
// must not allocate a multi-gigabyte array.
const MAX_ARRAY_INDEX = 100_000;

const isIndexSegment = (s: string): boolean => {
  const n = Number(s);
  return Number.isInteger(n) && n >= 0 && String(n) === s;
};

// Hot path: every field subscription re-resolves its path on every store
// notification (getAtPath in selectors), so parsing is memoized — a form's
// paths are a small fixed set. Bounded as an LRU over Map insertion order:
// a hit re-inserts its key (moving it to the back) and an overflow evicts
// the front, so an app whose LIVE path set exceeds the cap keeps its hot
// paths cached instead of re-parsing every one of them after each reset
// (the old wholesale clear). Eviction only costs re-parsing, never
// correctness. Same delete-then-set recency idiom as useFieldArray's
// per-path id cache.
const PARSE_CACHE_MAX = 4096;
const parseCache = new Map<string, readonly PathSegment[]>();

export const parsePath = (path: string): readonly PathSegment[] => {
  const cached = parseCache.get(path);
  if (cached !== undefined) {
    parseCache.delete(path);
    parseCache.set(path, cached);
    return cached;
  }
  // Frozen because the array is now SHARED across every caller (and cached):
  // parsePath is a public export, and pre-cache each call returned a private
  // array that was safe to mutate. Freezing enforces the `readonly` type at
  // runtime so an external `.sort()`/`.reverse()`/`.push()` throws instead of
  // silently corrupting the cache for every later lookup of this path.
  const segments = Object.freeze(
    path === ""
      ? []
      : path.split(".").map((s) => (isIndexSegment(s) ? Number(s) : s)),
  );
  if (parseCache.size >= PARSE_CACHE_MAX) {
    const oldest = parseCache.keys().next().value;
    if (oldest !== undefined) parseCache.delete(oldest);
  }
  parseCache.set(path, segments);
  return segments;
};

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

// The existing container decides how a segment is interpreted: arrays take
// numeric segments as indices, records take any segment as a string key (so a
// z.record keyed "0" reads/writes the record key, not an array index). Only
// when the container is absent does the segment type pick what gets created.
const readSegment = (obj: unknown, segment: PathSegment): unknown => {
  if (obj == null) return undefined;
  if (Array.isArray(obj)) {
    return typeof segment === "number" ? obj[segment] : undefined;
  }
  // Own properties only: a runtime-built path like "lookup.constructor" on a
  // z.record must read as absent, not leak Object.prototype members as field
  // values.
  return isPlainRecord(obj) && Object.hasOwn(obj, String(segment))
    ? obj[String(segment)]
    : undefined;
};

export const getAtPath = (obj: unknown, path: string): unknown =>
  parsePath(path).reduce<unknown>(readSegment, obj);

export type SlotAtPath =
  | Readonly<{ exists: true; value: unknown }>
  | Readonly<{ exists: false }>;

// Resolve `path` while checking that every segment is read from a real
// container: an in-range array index, or a key on a plain record (containers
// decide, mirroring readSegment). A segment into an absent or non-container
// value addresses no slot at all — a full-form parse would key that error at
// the missing ANCESTOR, not here, so field-scoped validation must skip it
// rather than parse the leaf's subschema against undefined (which would
// fabricate a spurious "required" error the full pass never produces). Note
// this checks the CONTAINER, not the value: a leaf that is undefined at the
// FINAL step through a real record is still an addressable (legitimately
// empty) slot. Returns the resolved value so callers don't walk twice.
export const slotAtPath = (obj: unknown, path: string): SlotAtPath => {
  const walked = parsePath(path).reduce<
    Readonly<{ ok: boolean; current: unknown }>
  >(
    (acc, segment) => {
      const container = acc.current;
      const addressable =
        typeof segment === "number"
          ? Array.isArray(container)
            ? segment < container.length
            : isPlainRecord(container)
          : isPlainRecord(container);
      return !acc.ok || !addressable
        ? { ok: false, current: undefined }
        : { ok: true, current: readSegment(container, segment) };
    },
    { ok: true, current: obj },
  );
  return walked.ok ? { exists: true, value: walked.current } : { exists: false };
};

// Whether the path addresses an OWN slot: every step reads a real
// container's own key / in-range array index, the final segment included.
// This is stricter than slotAtPath, which treats a MISSING final key on a
// real record as an addressable (legitimately empty) slot — here it reads
// false. The consumer is setValue's identity guard: writing `undefined`
// over an ABSENT key is NOT a no-op (it creates the key, a real state
// change — key-count dirtiness, persisted shape), while writing it over a
// key that exists holding undefined is.
export const hasOwnSlot = (obj: unknown, path: string): boolean =>
  parsePath(path).reduce<Readonly<{ ok: boolean; current: unknown }>>(
    (acc, segment) => {
      const container = acc.current;
      const owns = Array.isArray(container)
        ? typeof segment === "number" && segment < container.length
        : isPlainRecord(container) && Object.hasOwn(container, String(segment));
      return !acc.ok || !owns
        ? { ok: false, current: undefined }
        : { ok: true, current: readSegment(container, segment) };
    },
    { ok: true, current: obj },
  ).ok;

// What a refused write hands back, at every level up to setAtPath, which
// answers with the object it was given. The refusal used to travel as "the
// same slot back", and through a container that was not there yet that slot
// is undefined, which is also a value a caller may write: the levels above
// could not tell the two apart and built the missing spine anyway, holding
// undefined where the refused value would have gone, right after warning
// "value left unchanged".
const REFUSED: unique symbol = Symbol("formstand.refusedWrite");

const writeIntoArray = (
  arr: readonly unknown[],
  index: number,
  rest: readonly PathSegment[],
  value: unknown,
  kindAt: ContainerKindAt | undefined,
  prefix: readonly PathSegment[],
): readonly unknown[] | typeof REFUSED => {
  const length = Math.max(arr.length, index + 1);
  const child = writeSegments(arr[index], rest, value, kindAt, [
    ...prefix,
    index,
  ]);
  if (child === REFUSED) return REFUSED;
  // A write of the value the slot already holds changes nothing; the array
  // is then unchanged too, so callers see the same reference (see setValue).
  if (index < arr.length && child === arr[index]) return arr;
  return Array.from({ length }, (_, i) => (i === index ? child : arr[i]));
};

const refusesHugeIndex = (index: number): boolean => {
  if (index > MAX_ARRAY_INDEX) {
    console.warn(
      `[formstand] refusing to write array index ${index} (max ${MAX_ARRAY_INDEX}); value left unchanged.`,
    );
    return true;
  }
  return false;
};

const writeSegments = (
  obj: unknown,
  segments: readonly PathSegment[],
  value: unknown,
  kindAt: ContainerKindAt | undefined,
  prefix: readonly PathSegment[],
): unknown => {
  const [head, ...rest] = segments;
  if (head === undefined) return value;

  if (Array.isArray(obj)) {
    if (typeof head !== "number") {
      console.warn(
        `[formstand] cannot write string key "${head}" into an array; value left unchanged.`,
      );
      return REFUSED;
    }
    if (refusesHugeIndex(head)) return REFUSED;
    return writeIntoArray(obj, head, rest, value, kindAt, prefix);
  }

  // Records take any segment as a string key (mirroring readSegment), so a
  // z.record keyed by a large numeric id is writable — the array-index cap
  // only applies where an array actually exists or would be created.
  if (isPlainRecord(obj)) {
    // Spreading is only safe for PLAIN objects: spreading a Date/Map/Set or
    // class instance keeps own enumerable props but drops the prototype (and
    // for Map/Set, every entry) — the original would be silently destroyed.
    // Refuse, like the other unwritable shapes above.
    if (!isPlainObject(obj)) {
      console.warn(
        `[formstand] cannot write key "${String(head)}" through a non-plain object (Date/Map/Set/class instance); value left unchanged.`,
      );
      return REFUSED;
    }
    const key = String(head);
    // Own keys only, as in readSegment: "__proto__" on an object with no
    // such key of its own read Object.prototype, which is a plain object, so
    // the write went into a copy of IT where the next segment asked for an
    // array.
    const owned = Object.hasOwn(obj, key);
    const current = owned ? obj[key] : undefined;
    const child = writeSegments(current, rest, value, kindAt, [
      ...prefix,
      key,
    ]);
    // A refused write below rebuilds no spine (watchers used to fire, the
    // op log was cleared and spine server verdicts released although
    // "value left unchanged" had just been warned).
    if (child === REFUSED) return REFUSED;
    // The value the key already holds: keep this object too. An undefined
    // written over an ABSENT key is a real change (it creates the key), so
    // the own-key check keeps that write.
    if (owned && child === current) return obj;
    return { ...obj, [key]: child };
  }

  // Absent (or non-container) value: create a container. The schema's
  // answer for this slot wins when the caller supplied one (a z.record
  // keyed "0" must not become an array, and a z.array must not become a
  // record); otherwise the segment type decides, as the docs state.
  const kind =
    kindAt?.(prefix.map(String).join(".")) ??
    (typeof head === "number" ? "array" : "record");
  if (kind === "array") {
    if (typeof head !== "number") {
      console.warn(
        `[formstand] cannot write string key "${head}" into an array; value left unchanged.`,
      );
      return REFUSED;
    }
    if (refusesHugeIndex(head)) return REFUSED;
    return writeIntoArray([], head, rest, value, kindAt, prefix);
  }
  const key = String(head);
  const child = writeSegments(undefined, rest, value, kindAt, [...prefix, key]);
  return child === REFUSED ? REFUSED : { [key]: child };
};

// `containerKindAt` is optional so the bare utility keeps its segment-type
// rule; createForm passes the schema-derived resolver from validation.ts.
export const setAtPath = <T>(
  obj: T,
  path: string,
  value: unknown,
  containerKindAt?: ContainerKindAt,
): T => {
  const written = writeSegments(obj, parsePath(path), value, containerKindAt, []);
  return (written === REFUSED ? obj : written) as T;
};
