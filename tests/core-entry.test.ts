import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as core from "formstand/core";
import * as main from "formstand";

// formstand/core is for code React's server build runs, where a React client
// API is missing at load. scripts/check-entries.mjs loads the built entry
// there; this names the file when an import creeps in.
describe("formstand/core", () => {
  it("imports nothing that brings React in", () => {
    const allowed = ["zod", "zustand/middleware", "zustand/vanilla"];
    const offenders = readdirSync("src/core").flatMap((file) =>
      [...readFileSync(join("src/core", file), "utf8").matchAll(
        /^(?:import|export)\b[^;]*?from "([^"]+)"/gm,
      )]
        .map(([, from]) => from ?? "")
        .filter((from) => !from.startsWith("./") && !allowed.includes(from))
        .map((from) => `${file}: ${from}`),
    );
    expect(offenders).toEqual([]);
  });

  it("is a part of the main entry, not a second library", () => {
    const names = Object.keys(core) as readonly (keyof typeof core)[];
    expect(names).toContain("createForm");
    expect(names.filter((name) => main[name] !== core[name])).toEqual([]);
  });
});
