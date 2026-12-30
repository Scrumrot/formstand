import { defineConfig } from "tsup";

export default defineConfig({
  // The devtools panel is its own entry so `formstand/devtools` resolves to
  // a chunk the main entry never pulls in: importing formstand must not drag
  // a debugging UI into a production bundle.
  entry: [
    "src/index.ts",
    "src/core/index.ts",
    "src/devtools/index.ts",
    "src/testing/index.ts",
  ],
  format: ["esm", "cjs"],
  // tsup splits only ESM unless told to. Unsplit, each CJS entry carried its
  // own copy of the core, and the core keeps module state (the array op log):
  // a form from formstand/core under formstand's hooks lost the log, and
  // removing a row kept the wrong row's id. scripts/check-entries.mjs.
  splitting: true,
  dts: true,
  sourcemap: true,
  clean: true,
  treeshake: true,
  target: "es2022",
  external: ["react", "zustand", "zod"],
});
