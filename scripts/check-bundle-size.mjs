// Fails CI when a built artifact outgrows its budget. The lazy-chunk work
// took the playground's main bundle from 2.95 MB to 381 kB with nothing
// guarding it, and the library's three entries had no size check at all;
// the test suite cannot see either regression. Budgets are gzip bytes (what
// ships over the wire, and steadier across minifier versions than raw
// bytes), set a few percent above the measured size the way the coverage
// thresholds sit a few points under measured: a deliberate growth raises the
// budget in the same PR, an accidental one fails here.
//
// Runs after `npm run build` (library) and the examples build (playground),
// which is why both sets are in one script: the CI step order already has
// both artifacts on disk by the time it runs. The playground entry's file
// name carries a content hash, so it is matched by prefix.
import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

// { label, resolve the file(s), gzip budget in bytes }
//
// A library entry is measured TOGETHER with the chunks it imports (the
// `./chunk-*.js` files tsup's code splitting emits for code shared between
// entries): what a consumer ships is the entry plus its chunks, and the
// split between them is an accounting detail that moves whenever another
// entry starts or stops sharing a module. The devtools panel dropping its
// one import from path.ts moved 5 kB of raw source from a shared chunk into
// index.js and read as growth here while the total was unchanged.
//
// The playground's script is measured the same way, for the same reason: the
// entry plus everything it imports statically is what a first visit
// downloads. Vite 8.4 (rolldown 1.3) folds most of those chunks into the
// entry, which took the entry file alone from 116 kB to 158 kB while the
// first load went from 162 kB in 8 files to 159 kB in 2. A lazy demo tab
// pulled into the first load still fails here, whichever file it lands in.
//
// Re-based on 2026-11-12 for the November review fixes (the async passes
// release their flags on rejection, full-parse passes prune stale errors,
// persist fills required gaps and asks the schema about kind changes,
// submit takes an options object, createFormHooks binds every hook):
// the ESM entry plus its chunks measured 23.2 kB, the CJS entry 22.8 kB.
//
// Raised on 2026-12-18 for the December edge-case review fixes (a refused
// write travels as its own value, array ops and resetField disown the
// passes under them, the debounced validation watches for a rebase, the
// blank a pipe takes is judged per blank): about 0.7 kB on each entry, to
// 25.7 kB ESM and 25.4 kB CJS.
//
// Raised on 2026-12-30 for the two async and unreadable-text fixes (a full
// parse re-runs on live values; text an input cannot read is form state that
// every validation pass reports): about 1.6 kB on each entry before
// minification, to 27.9 kB ESM and 27.5 kB CJS.
//
// Raised again the same day for the formstand/core entry. Its code moved into
// chunks shared with the main entry, in CJS as well (one copy of the core,
// see tsup.config.ts), and split files compress a little worse and carry
// their own import lines: 28.4 kB ESM and 29.0 kB CJS for the same code.
// The nested entries (core, devtools, testing) import `../chunk-*`, which this
// script used to miss: devtools and testing did not grow, their shared chunks
// are counted now.
const BUDGETS = [
  { label: "formstand (ESM)", file: "dist/index.js", budget: 30_000 },
  { label: "formstand (CJS)", file: "dist/index.cjs", budget: 30_700 },
  { label: "formstand/core", file: "dist/core/index.js", budget: 18_600 },
  { label: "formstand/devtools", file: "dist/devtools/index.js", budget: 4_100 },
  { label: "formstand/testing", file: "dist/testing/index.js", budget: 980 },
  {
    label: "playground first load (JS)",
    glob: { dir: "examples/dist/assets", prefix: "index-", suffix: ".js" },
    budget: 168_000,
  },
  {
    label: "playground main stylesheet",
    glob: { dir: "examples/dist/assets", prefix: "index-", suffix: ".css" },
    budget: 8_000,
  },
];

const resolveFile = (entry) => {
  if (entry.file !== undefined) return entry.file;
  const { dir, prefix, suffix } = entry.glob;
  const matches = fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((name) => name.startsWith(prefix) && name.endsWith(suffix))
    : [];
  return matches.length === 1 ? path.join(dir, matches[0]) : null;
};

const gzipBytes = (file) => gzipSync(fs.readFileSync(file)).length;

// The sibling files a file pulls in at load, by its own static import,
// export-from and require statements. A dynamic `import("./x.js")` has a
// parenthesis where this wants the quote, so lazy chunks stay out. The
// playground bundle also carries its demos' source as text, whose relative
// imports match too; none of them names a file that exists beside the bundle.
const staticImports = (file) => {
  const source = fs.readFileSync(file, "utf8");
  const dir = path.dirname(file);
  return [
    ...source.matchAll(/(?:from|import|require\()\s*["'`](\.{1,2}\/[^"'`]+)["'`]/g),
  ]
    .map(([, sibling]) => path.join(dir, sibling))
    .filter((sibling) => fs.existsSync(sibling));
};

// The entry and every file reachable from it, each counted once: shared
// chunks import each other, in the playground build more than one level deep.
const loadedFiles = (file, seen = []) =>
  seen.includes(file)
    ? seen
    : staticImports(file).reduce(
        (files, sibling) => loadedFiles(sibling, files),
        [...seen, file],
      );

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} kB`;

const results = BUDGETS.map((entry) => {
  const file = resolveFile(entry);
  if (file === null || !fs.existsSync(file)) {
    return { ...entry, file, size: null };
  }
  return {
    ...entry,
    file,
    size: loadedFiles(file).reduce((sum, part) => sum + gzipBytes(part), 0),
  };
});

results.forEach(({ label, file, size, budget }) => {
  if (size === null) {
    console.error(`${label}: artifact not found (${file ?? "no unique match"}); build first.`);
    return;
  }
  const pct = ((size / budget) * 100).toFixed(0);
  const verdict = size <= budget ? "ok" : "OVER BUDGET";
  console.log(`${label}: ${kb(size)} gzip of ${kb(budget)} (${pct}%) ${verdict}`);
});

const failed = results.filter(({ size, budget }) => size === null || size > budget);
if (failed.length > 0) {
  console.error(
    `\n${failed.length} artifact${failed.length === 1 ? "" : "s"} over budget or missing. ` +
      "A deliberate growth raises the budget in scripts/check-bundle-size.mjs in the same change.",
  );
  process.exitCode = 1;
}
