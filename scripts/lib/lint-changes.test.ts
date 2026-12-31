import { describe, expect, it } from "vite-plus/test";

import { addedLintErrors, errorsByRule, lintErrors } from "./lint-changes.ts";

const error = (filename: string, code: string, line = 1) => ({
  message: `${code} is broken`,
  code,
  severity: "error",
  filename,
  labels: [{ span: { line } }],
});

describe("addedLintErrors", () => {
  it("lets a file keep the errors it had, wherever they moved", () => {
    const before = [error("a.ts", "memo", 3), error("a.ts", "memo", 9)];
    expect(addedLintErrors(before, [error("a.ts", "memo", 40), error("a.ts", "memo", 41)])).toEqual(
      [],
    );
  });

  it("reports a rule broken more often, a new rule, and any error in a new file", () => {
    const before = [error("a.ts", "memo", 3)];
    const after = [
      error("a.ts", "memo", 3),
      error("a.ts", "memo", 8),
      error("a.ts", "effect", 5),
      error("new.ts", "memo", 1),
    ];
    expect(
      addedLintErrors(before, after).map(({ added, found }) => [
        found[0]!.filename,
        found[0]!.code,
        added,
        found.length,
      ]),
    ).toEqual([
      ["a.ts", "memo", 1, 2],
      ["a.ts", "effect", 1, 1],
      ["new.ts", "memo", 1, 1],
    ]);
  });

  it("does not let one file's fix pay for another file's new error", () => {
    expect(addedLintErrors([error("a.ts", "memo")], [error("b.ts", "memo")])).toHaveLength(1);
  });
});

describe("lintErrors", () => {
  it("reads errors out of the report and rejects output that is not one", () => {
    const report = JSON.stringify({
      diagnostics: [error("a.ts", "memo"), { ...error("a.ts", "style"), severity: "warning" }],
    });
    expect(errorsByRule(lintErrors(`note\n${report}\n`))).toEqual([{ rule: "memo", count: 1 }]);
    expect(() => lintErrors("the linter crashed")).toThrow();
  });
});
