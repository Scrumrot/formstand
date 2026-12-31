// Checks two promises about the BUILT entries that the test suite, which runs
// on src/, cannot see. Runs after `npm run build`.
//
// 1. formstand/core loads where React is not installed, and where React's
//    server build is resolved, in both module formats.
// 2. Every entry shares one copy of the core. The core keeps module state (the
//    array op log), so with a copy each, a form made by formstand/core is a
//    stranger to formstand's hooks: they guess which of two equal rows was
//    removed, and keep the wrong one's id, focus and text.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";

const require = createRequire(import.meta.url);

const loadsOnTheServer = (source) => {
  try {
    execFileSync(
      process.execPath,
      ["--conditions=react-server", "--input-type=module", "-e", source],
      { stdio: "pipe" },
    );
    return null;
  } catch (error) {
    return String(error.stderr ?? error);
  }
};

const dom = new JSDOM("<!doctype html><body></body>");
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  IS_REACT_ACT_ENVIRONMENT: true,
});
const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { z } = await import("zod");

// Remove the first of three equal rows: only the op log says which one went.
const keepsTheRightRows = ({ createForm }, { useFieldArray }) => {
  const form = createForm(z.object({ rows: z.array(z.string()) }), {
    initialValues: { rows: ["", "", ""] },
  });
  const seen = [];
  const Probe = () => {
    seen.push(useFieldArray(form, "rows").fields.map(({ id }) => id));
    return null;
  };
  const root = createRoot(dom.window.document.createElement("div"));
  act(() => root.render(createElement(Probe)));
  const before = seen.at(-1);
  act(() => form.arrayRemove("rows", 0));
  const after = seen.at(-1);
  act(() => root.unmount());
  return after.join() === before.slice(1).join();
};

// A loader hook that refuses React stands in for its absence: the repo's own
// node_modules would otherwise answer.
const withoutReact = (source) => `
  import { registerHooks } from "node:module";
  registerHooks({ resolve: (name, context, next) => {
    if (/^react(-dom)?(\\/|$)/.test(name)) throw new Error("React was imported");
    return next(name, context);
  } });
  ${source}`;

const url = (file) => new URL(`../dist/${file}`, import.meta.url).href;
const checks = [
  [
    "formstand/core (ESM) loads without React",
    loadsOnTheServer(
      withoutReact(`await import(${JSON.stringify(url("core/index.js"))})`),
    ),
  ],
  [
    "formstand/core (CJS) loads without React",
    loadsOnTheServer(
      withoutReact(`await import(${JSON.stringify(url("core/index.cjs"))})`),
    ),
  ],
  [
    "formstand/core (ESM) loads under react-server",
    loadsOnTheServer(`await import(${JSON.stringify(url("core/index.js"))})`),
  ],
  [
    "formstand/core (CJS) loads under react-server",
    loadsOnTheServer(`await import(${JSON.stringify(url("core/index.cjs"))})`),
  ],
  [
    "ESM entries share one core",
    keepsTheRightRows(
      await import(url("core/index.js")),
      await import(url("index.js")),
    )
      ? null
      : "a formstand/core form lost its row ids under formstand's hooks",
  ],
  [
    "CJS entries share one core",
    keepsTheRightRows(
      require("../dist/core/index.cjs"),
      require("../dist/index.cjs"),
    )
      ? null
      : "a formstand/core form lost its row ids under formstand's hooks",
  ],
];

checks.forEach(([label, problem]) =>
  console.log(problem === null ? `ok    ${label}` : `FAIL  ${label}\n${problem}`),
);
process.exit(checks.every(([, problem]) => problem === null) ? 0 : 1);
