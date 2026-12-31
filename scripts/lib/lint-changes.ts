export interface LintDiagnostic {
  readonly message: string;
  readonly code?: string;
  readonly severity: string;
  readonly filename: string;
  readonly labels?: ReadonlyArray<{ readonly span: { readonly line: number } }>;
}

/** The errors in the linter's `--format=json` output. Throws when the output is not a report. */
export function lintErrors(stdout: string): ReadonlyArray<LintDiagnostic> {
  const report: { readonly diagnostics: ReadonlyArray<LintDiagnostic> } = JSON.parse(
    stdout.slice(stdout.indexOf("{"), stdout.lastIndexOf("}") + 1),
  );
  return report.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
}

const ruleOf = (diagnostic: LintDiagnostic) => diagnostic.code ?? diagnostic.message;

/** Errors per rule, most first. */
export function errorsByRule(errors: ReadonlyArray<LintDiagnostic>) {
  return [...Map.groupBy(errors, ruleOf)]
    .map(([rule, found]) => ({ rule, count: found.length }))
    .toSorted((left, right) => right.count - left.count);
}

/**
 * The rules a change breaks more often in a file than before it, with every place they are broken
 * there now. Line numbers move, so which of those places is the new one cannot be told.
 */
export function addedLintErrors(
  before: ReadonlyArray<LintDiagnostic>,
  after: ReadonlyArray<LintDiagnostic>,
) {
  const key = (diagnostic: LintDiagnostic) =>
    `${diagnostic.filename.replaceAll("\\", "/")}\0${ruleOf(diagnostic)}`;
  const earlier = Map.groupBy(before, key);
  return [...Map.groupBy(after, key)].flatMap(([group, found]) => {
    const added = found.length - (earlier.get(group)?.length ?? 0);
    return added > 0 ? [{ added, found }] : [];
  });
}
