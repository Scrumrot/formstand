import type { z } from "zod";

// The library reads schemas and never builds one, so it has no use for zod at
// run time beyond asking "which class is this". Asking with `instanceof`
// meant a value import of the whole `z` namespace, which bundlers that keep a
// namespace whole (esbuild) shipped in full, locales included, to apps whose
// own schemas had been tree-shaken. Everything here is a type import.
//
// The names are the classes the walks in validation.ts tell apart.
type ZodKinds = Readonly<{
  ZodAny: z.ZodAny;
  ZodArray: z.ZodArray;
  ZodBigInt: z.ZodBigInt;
  ZodBoolean: z.ZodBoolean;
  ZodCatch: z.ZodCatch;
  ZodCodec: z.ZodCodec;
  ZodCustom: z.ZodCustom;
  ZodDate: z.ZodDate;
  ZodDefault: z.ZodDefault;
  ZodDiscriminatedUnion: z.ZodDiscriminatedUnion;
  ZodEnum: z.ZodEnum;
  ZodFile: z.ZodFile;
  ZodIntersection: z.ZodIntersection;
  ZodLazy: z.ZodLazy;
  ZodLiteral: z.ZodLiteral;
  ZodMap: z.ZodMap;
  ZodNaN: z.ZodNaN;
  ZodNever: z.ZodNever;
  ZodNonOptional: z.ZodNonOptional;
  ZodNull: z.ZodNull;
  ZodNullable: z.ZodNullable;
  ZodNumber: z.ZodNumber;
  ZodObject: z.ZodObject;
  ZodOptional: z.ZodOptional;
  ZodPipe: z.ZodPipe;
  ZodPrefault: z.ZodPrefault;
  ZodReadonly: z.ZodReadonly;
  ZodRecord: z.ZodRecord;
  ZodSet: z.ZodSet;
  ZodString: z.ZodString;
  ZodSymbol: z.ZodSymbol;
  ZodTemplateLiteral: z.ZodTemplateLiteral;
  ZodTransform: z.ZodTransform;
  ZodTuple: z.ZodTuple;
  ZodUndefined: z.ZodUndefined;
  ZodUnion: z.ZodUnion;
  ZodUnknown: z.ZodUnknown;
  ZodVoid: z.ZodVoid;
}>;

export type ZodKind = keyof ZodKinds;

// `s instanceof z[kind]`, without `z`. zod 4 answers instanceof from this
// same set of names (Symbol.hasInstance in core.$constructor), so the two
// agree by construction, subclasses included, and across two copies of zod.
//
// Not `def.type`, though it is the tag zod documents: it is coarser than the
// classes. z.exactOptional() is tagged "optional" and refuses the undefined
// an optional takes, and a codec is tagged "pipe".
export const isZod = <K extends ZodKind>(
  s: z.core.$ZodType | null | undefined,
  kind: K,
): s is ZodKinds[K] => s?._zod?.traits?.has(kind) === true;
