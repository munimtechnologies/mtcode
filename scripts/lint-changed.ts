// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- a CI entry point around git and the linter
// Keeps a change from adding lint errors while the fork still has a backlog of them.
//
//   node scripts/lint-changed.ts <base>     fail on lint errors <base>..HEAD adds to the files it changes
//   node scripts/lint-changed.ts --backlog  count the errors in the whole repository, never failing on them
//
// A file that lints clean must stay clean, and one with old errors may not gain any. The base
// versions are checked out for the comparison and then put back, so commit your work first.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { addedLintErrors, errorsByRule, lintErrors } from "./lib/lint-changes.ts";

const root = NodePath.join(import.meta.dirname, "..");
const git = (...args: ReadonlyArray<string>) =>
  NodeChildProcess.execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });

function lint(files: ReadonlyArray<string>) {
  // Only the Effect build of Oxlint knows every rule, so this starts it as lint-staged.ts does.
  const result = NodeChildProcess.spawnSync(
    process.execPath,
    [
      NodePath.join(root, "node_modules/@effect/tsgo/dist/effect-tsgo.cjs"),
      "vp",
      "lint",
      "--no-error-on-unmatched-pattern",
      "--format=json",
      ...files,
    ],
    { cwd: root, encoding: "utf8", maxBuffer: 512 * 1024 * 1024 },
  );
  if (result.error) throw result.error;
  let errors: ReturnType<typeof lintErrors> | undefined;
  try {
    errors = lintErrors(result.stdout);
  } catch {
    errors = undefined;
  }
  // A linter that failed without naming an error did not check anything.
  if (errors === undefined || (result.status !== 0 && errors.length === 0)) {
    console.error(result.stdout.slice(0, 20_000), result.stderr);
    throw new Error(`The linter exited with ${result.status} and no readable report`);
  }
  return errors;
}

function reportBacklog() {
  const errors = lint([]);
  const lines = [
    `Lint backlog: ${errors.length} errors in ${new Set(errors.map(({ filename }) => filename)).size} files`,
    ...errorsByRule(errors).map(({ rule, count }) => `${String(count).padStart(6)}  ${rule}`),
  ];
  console.log(lines.join("\n"));
  if (process.env.GITHUB_STEP_SUMMARY) {
    NodeFS.appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### ${lines[0]}\n\n\`\`\`\n${lines.slice(1).join("\n")}\n\`\`\`\n`,
    );
  }
}

function lintChanges(base: string) {
  const changed = (filter: string) =>
    git("diff", "--name-only", "-z", "--no-renames", `--diff-filter=${filter}`, base, "HEAD")
      .split("\0")
      .filter((file) => /\.(?:[cm]?[jt]sx?|astro)$/.test(file));
  const files = changed("AM");
  if (files.length === 0) {
    console.log("No lintable files changed");
    return;
  }
  const after = lint(files);
  const modified = changed("M");
  let before: typeof after = [];
  if (after.length > 0 && modified.length > 0) {
    if (git("status", "--porcelain", "--untracked-files=no") !== "")
      throw new Error("Commit or stash your changes first: this checks out other file versions");
    try {
      git("checkout", base, "--", ...modified);
      before = lint(modified);
    } finally {
      git("checkout", "HEAD", "--", ...modified);
    }
  }
  const added = addedLintErrors(before, after);
  for (const { added: count, found } of added) {
    for (const { filename, labels, code, message } of found) {
      const line = labels?.[0]?.span.line ?? 1;
      const text = `${code ?? "lint"}: ${message}`.replaceAll("%", "%25").replaceAll("\n", "%0A");
      console.log(`::error file=${filename},line=${line}::${text}`);
    }
    if (found.length > count)
      console.log(`${count} of these ${found.length} are new in ${found[0]!.filename}`);
  }
  console.log(
    `${files.length} changed files: ${after.length} lint errors now, ${before.length} before`,
  );
  if (added.length > 0) process.exitCode = 1;
}

const [target] = process.argv.slice(2);
if (target === "--backlog") reportBacklog();
else if (target === undefined) throw new Error("Usage: node scripts/lint-changed.ts <base>");
else lintChanges(target);
