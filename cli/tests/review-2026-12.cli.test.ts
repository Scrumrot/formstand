import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { main, parseArgs, regenerateWatched, resolveOptions } from "../src/cli";
import { type WizardIo, runWizard } from "../src/wizard";
import { captureStderr, freshTmpDir, zodFixture } from "./helpers";

// The December 2026 review, command line and wizard: flag and config
// lookups that reached Object.prototype, a --watch that died on the first
// broken save, a --wizard --json that started the interview, and a wizard
// name question that accepted what the flag parser then refused.

// Names every object inherits. Each one used to answer a lookup in a
// plain-object table.
const PROTOTYPE_NAMES = ["toString", "constructor", "__proto__", "hasOwnProperty", "valueOf"];

describe("flag and config tables are read by own key only", () => {
  // COLUMNS_BY_TEXT and VALUE_FLAGS are plain objects, and both were
  // indexed with the user's text: `--columns toString` found
  // Object.prototype.toString, which is not undefined, so it was accepted
  // as the column count (and emitted as one column), and a positional
  // input named `toString` was read as a value flag.
  it.each(PROTOTYPE_NAMES)("--columns %s is refused like any other bad value", (name) => {
    expect(parseArgs(["schema.ts", "--columns", name])).toEqual({
      kind: "error",
      message: `--columns must be 1, 2, or 3, got "${name}"`,
    });
  });

  it("the three real column counts still parse", () => {
    ["1", "2", "3"].forEach((text) => {
      const parsed = parseArgs(["schema.ts", "--columns", text]);
      expect(parsed.kind === "ok" ? parsed.options.columns : null).toBe(Number(text));
    });
  });

  it.each(PROTOTYPE_NAMES)("a positional input named %s is the input", (name) => {
    const parsed = parseArgs([name, "--out", "Form.tsx"]);
    expect(parsed.kind).toBe("ok");
    if (parsed.kind !== "ok") return;
    expect(parsed.options.input).toBe(name);
    expect(parsed.options.out).toBe("Form.tsx");
    // And it reaches the run as a file name: the error is about the file.
  });

  it("such an input fails as a missing file, not as a flag without a value", async () => {
    const text = await captureStderr(async () => {
      expect(await main(["toString"])).toBe(1);
    });
    expect(text).toContain("error: input file not found: toString");
    expect(text).not.toContain("missing value");
  });

  it("the value flags themselves are untouched", () => {
    const parsed = parseArgs(["schema.ts", "--name", "ProfileForm", "--export", "s"]);
    expect(parsed.kind === "ok" ? parsed.options : null).toMatchObject({
      input: "schema.ts",
      name: "ProfileForm",
      exportName: "s",
    });
    expect(parseArgs(["schema.ts", "--out"])).toEqual({
      kind: "error",
      message: "missing value for --out",
    });
  });

  it.each(["toString", "constructor", "__proto__"])(
    'a config file with columns: "%s" is refused',
    async (name) => {
      // The config reader did the same lookup: the run exited 0 with one
      // column, where columns: "7" was an error.
      const dir = freshTmpDir(`review-2026-12-config-columns-${name}`);
      const config = path.join(dir, "formstand.config.ts");
      fs.writeFileSync(
        config,
        `export default { columns: ${JSON.stringify(name)} };\n`,
        "utf8",
      );
      const text = await captureStderr(async () => {
        expect(await main([zodFixture, "--config", config])).toBe(1);
      });
      expect(text).toContain("columns must be 1, 2, or 3");
    },
  );

  it("a config file with a real column count still applies", async () => {
    const dir = freshTmpDir("review-2026-12-config-columns-ok");
    const config = path.join(dir, "formstand.config.ts");
    fs.writeFileSync(config, `export default { columns: "2" };\n`, "utf8");
    const out = path.join(dir, "Form.tsx");
    await captureStderr(async () => {
      expect(
        await main([zodFixture, "--config", config, "--sections", "panel", "--out", out]),
      ).toBe(0);
    });
    expect(fs.readFileSync(out, "utf8")).toContain(
      'gridTemplateColumns: "repeat(auto-fit, minmax(max(220px, calc((100% - 16px) / 2)), 1fr))"',
    );
  });
});

describe("--watch survives a save it cannot generate from", () => {
  // The watcher's callback ran `void run(...).then(...)`. A run that
  // RETURNS an error code printed "regeneration failed; still watching",
  // but a broken TypeScript file or invalid JSON makes run() THROW, and
  // with no catch the rejection was unhandled: Node printed a stack and
  // the watch process exited 1 on the first half-typed save. No fs.watch
  // here (its promise never resolves): the regeneration the callback
  // performs is tested at its own seam.
  const write = (file: string, body: readonly string[]): void => {
    fs.writeFileSync(file, [...body, ""].join("\n"), "utf8");
  };
  const optionsFor = (argv: readonly string[]): ReturnType<typeof resolveOptions> => {
    const parsed = parseArgs(argv);
    if (parsed.kind !== "ok") throw new Error("expected the flags to parse");
    return resolveOptions(parsed.options, {});
  };

  it("a TypeScript syntax error is reported and the next save regenerates", async () => {
    const dir = freshTmpDir("review-2026-12-watch-ts");
    const input = path.join(dir, "watchedSchema.ts");
    const out = path.join(dir, "WatchedForm.tsx");
    const good = [
      `import { z } from "zod";`,
      "export const watchedSchema = z.object({ name: z.string() });",
    ];
    write(input, good);
    const options = optionsFor([input, "--out", out]);
    expect(await main([input, "--out", out])).toBe(0);

    write(input, [`import { z } from "zod";`, "export const watchedSchema = z.object({ name: z.string( });"]);
    const broken = await regenerateWatched(options);
    expect(broken.kind).toBe("threw");
    expect(broken.kind === "threw" ? broken.message : "").toContain("could not load");
    // The last good output is still on disk.
    expect(fs.readFileSync(out, "utf8")).toContain('path={"name"}');

    write(input, [
      `import { z } from "zod";`,
      "export const watchedSchema = z.object({ name: z.string(), nickname: z.string() });",
    ]);
    const stderr = await captureStderr(async () => {
      expect(await regenerateWatched(options)).toEqual({ kind: "regenerated" });
    });
    expect(stderr).toContain("wrote ");
    expect(fs.readFileSync(out, "utf8")).toContain('path={"nickname"}');
  });

  it("invalid JSON is reported the same way", async () => {
    const dir = freshTmpDir("review-2026-12-watch-json");
    const input = path.join(dir, "profile.json");
    const out = path.join(dir, "ProfileForm.tsx");
    fs.writeFileSync(
      input,
      JSON.stringify({ type: "object", properties: { name: { type: "string" } } }),
      "utf8",
    );
    const options = optionsFor([input, "--out", out]);
    expect(await main([input, "--out", out])).toBe(0);
    fs.writeFileSync(input, '{ "type": "object", "properties": ', "utf8");
    const outcome = await regenerateWatched(options);
    expect(outcome.kind).toBe("threw");
    expect(outcome.kind === "threw" ? outcome.message : "").toContain(
      "could not parse",
    );
  });

  it("a run that reports its own error is still a plain failure", async () => {
    const dir = freshTmpDir("review-2026-12-watch-missing");
    const options = optionsFor([path.join(dir, "gone.ts"), "--out", path.join(dir, "F.tsx")]);
    const stderr = await captureStderr(async () => {
      expect(await regenerateWatched(options)).toEqual({ kind: "failed" });
    });
    expect(stderr).toContain("error: input file not found");
  });
});

describe("--wizard beside --json is refused before the interview starts", () => {
  // The --json dispatch ran first: it stripped --json and re-entered main
  // with ["--wizard"] alone, so the "runs alone" check passed and the
  // interactive interview started under a caller that asked for one JSON
  // document. --manifest --json already answered with a JSON refusal.
  const neverAsked = (): Readonly<{ io: WizardIo; asked: () => number }> => {
    const state = { asked: 0 };
    return {
      io: {
        ask: () => {
          state.asked += 1;
          return Promise.reject(new Error("the wizard must not start"));
        },
        say: () => undefined,
        fileExists: () => true,
      },
      asked: () => state.asked,
    };
  };

  const captureStdout = async (
    run: () => Promise<number>,
  ): Promise<Readonly<{ code: number; stdout: string }>> => {
    const out: string[] = [];
    const spy = vi.spyOn(process.stdout, "write").mockImplementation(((
      chunk: unknown,
    ): boolean => {
      out.push(String(chunk));
      return true;
    }) as typeof process.stdout.write);
    try {
      return { code: await run(), stdout: out.join("") };
    } finally {
      spy.mockRestore();
    }
  };

  it.each([
    [["--wizard", "--json"]],
    [["--json", "--wizard"]],
    [["--wizard", "--json", "--ui", "mui"]],
  ])("%j answers with one JSON refusal", async (argv) => {
    const { io, asked } = neverAsked();
    const stderr = await captureStderr(async () => {
      const { code, stdout } = await captureStdout(() => main(argv, io));
      expect(code).toBe(1);
      expect(stdout.endsWith("\n")).toBe(true);
      expect(JSON.parse(stdout)).toEqual({
        ok: false,
        files: [],
        notes: [],
        error: "--wizard runs alone, it asks everything the other flags cover",
      });
    });
    expect(stderr).toBe("");
    expect(asked()).toBe(0);
  });

  it("without --json the refusal is the same text on stderr", async () => {
    const { io, asked } = neverAsked();
    const stderr = await captureStderr(async () => {
      expect(await main(["--wizard", "--ui", "mui"], io)).toBe(1);
    });
    expect(stderr).toBe(
      "error: --wizard runs alone, it asks everything the other flags cover\n",
    );
    expect(asked()).toBe(0);
  });
});

describe("the wizard's name question refuses what --name refuses", () => {
  // The question checked "is an identifier" only. `profileForm` passed, the
  // interview went on through every remaining question, and the composed
  // command then failed on "--name must start with an uppercase letter":
  // an invalid answer exited instead of re-asking.
  const scripted = (
    answers: readonly string[],
    fileExists: (filePath: string) => boolean = () => true,
  ): Readonly<{ io: WizardIo; said: readonly string[] }> => {
    const state = { next: 0 };
    const said: string[] = [];
    return {
      io: {
        ask: () => {
          const answer = answers[state.next];
          state.next += 1;
          return answer === undefined
            ? Promise.reject(new Error("input ended before the wizard finished"))
            : Promise.resolve(answer);
        },
        say: (line) => {
          said.push(line);
        },
        fileExists,
      },
      said,
    };
  };
  // input, mode, export, ui, layout, sections, columns, then the name.
  const BEFORE_NAME = ["src/schema.ts", "", "", "", "", "", ""];
  // out, live, form-prop, generate-now.
  const AFTER_NAME = ["", "", "", ""];

  it("a lowercase first letter re-asks, with the reason and the fix", async () => {
    const { io, said } = scripted([...BEFORE_NAME, "profileForm", "ProfileForm", ...AFTER_NAME]);
    const outcome = await runWizard(io);
    expect(outcome).toEqual({
      kind: "run",
      argv: ["src/schema.ts", "--name", "ProfileForm"],
    });
    expect(
      said.some(
        (line) =>
          line.includes("must start with an uppercase letter") &&
          line.includes("ProfileForm"),
      ),
    ).toBe(true);
  });

  it.each(["profileForm", "_form", "$form", "delete", "not valid", "1Form"])(
    'the wizard and the flag parser agree that "%s" is refused',
    async (name) => {
      expect(parseArgs(["schema.ts", "--name", name]).kind).toBe("error");
      const { io } = scripted([...BEFORE_NAME, name, "GoodName", ...AFTER_NAME]);
      const outcome = await runWizard(io);
      expect(outcome.argv).toEqual(["src/schema.ts", "--name", "GoodName"]);
    },
  );

  it.each(["ProfileForm", "A", "Form2", "Über"])(
    'and that "%s" is accepted or refused alike',
    async (name) => {
      // A refused name is followed by a second answer; an accepted one
      // must not be, or the spare answer would be read as the --out path.
      const accepted = parseArgs(["schema.ts", "--name", name]).kind === "ok";
      const { io } = scripted([
        ...BEFORE_NAME,
        name,
        ...(accepted ? [] : ["Fallback"]),
        ...AFTER_NAME,
      ]);
      const outcome = await runWizard(io);
      expect(outcome.argv).toEqual([
        "src/schema.ts",
        "--name",
        accepted ? name : "Fallback",
      ]);
    },
  );

  it("every name the wizard accepts runs through main without a --name error", async () => {
    const dir = freshTmpDir("review-2026-12-wizard-name");
    const out = path.join(dir, "NamedForm.tsx");
    const { io } = scripted(
      [
        zodFixture,
        "",
        "",
        "",
        "",
        "",
        "",
        "namedForm", // refused: re-asks
        "NamedForm",
        out,
        "",
        "",
        "",
      ],
      (filePath) => fs.existsSync(filePath),
    );
    const stderr = await captureStderr(async () => {
      expect(await main(["--wizard"], io)).toBe(0);
    });
    expect(stderr).not.toContain("--name must");
    expect(fs.readFileSync(out, "utf8")).toContain("export const NamedForm");
  });
});
