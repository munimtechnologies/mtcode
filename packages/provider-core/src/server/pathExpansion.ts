// oxlint-disable effecttsgo/node-builtin-import -- pure synchronous ~/ expansion with no Effect context to yield Path from
import * as NodePath from "node:path";

// Spawned processes lack shell expansion and would treat literal ~/ paths as relative.
export function expandHomePath(value: string, home: string): string {
  if (!value) return value;
  if (value === "~") return home;
  if (value.startsWith("~/") || value.startsWith("~\\")) {
    return NodePath.join(home, value.slice(2));
  }
  return value;
}

/**
 * Inverse of `expandHomePath` for display: a path at or below `home` is shown as `~` or `~/…`. Anything else is returned
 * unchanged, so callers can print server paths without leaking a long home
 * prefix into every label.
 */
export function collapseHomePath(value: string, home: string): string {
  if (value === home) return "~";
  for (const separator of ["/", "\\"]) {
    if (value.startsWith(home + separator)) {
      return `~${separator}${value.slice(home.length + 1)}`;
    }
  }
  return value;
}

const HOME_PATH_VARIABLES = new Set([
  "CODEX_HOME",
  "CLAUDE_CONFIG_DIR",
  "COPILOT_HOME",
  "GROK_HOME",
]);

export function expandHomeVariable(name: string, value: string, home: string): string {
  return HOME_PATH_VARIABLES.has(name) ? expandHomePath(value, home) : value;
}
