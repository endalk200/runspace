import fs from "node:fs";
import path from "node:path";

export interface CheckResult {
  name: string;
  pass: boolean;
  detail: string;
}

export interface CheckContext {
  /** Final answer text from the agent. */
  answer: string;
  /** Absolute path to the per-run copy of the workspace. */
  workspaceDir: string;
  /** Workspace-relative paths of files created during the run. */
  newFiles: string[];
  /** Workspace-relative paths of pre-existing files modified during the run. */
  changedFiles: string[];
}

export interface Check {
  name: string;
  run(ctx: CheckContext): { pass: boolean; detail: string };
}

export interface JudgeSpec {
  /** Ground-truth notes the judge scores the answer against. */
  expected: string;
  /** Extra case-specific scoring guidance. */
  rubric?: string;
  /** Include contents of files created during the run in the judge prompt. */
  includeNewFiles?: boolean;
}

export interface EvalCase {
  id: string;
  description: string;
  prompt: string;
  checks: Check[];
  judge: JudgeSpec;
}

export function readWorkspaceFile(ctx: CheckContext, rel: string): string | null {
  const full = path.join(ctx.workspaceDir, rel);
  return fs.existsSync(full) ? fs.readFileSync(full, "utf8") : null;
}

// ---------------------------------------------------------------------------
// Reusable deterministic checks
// ---------------------------------------------------------------------------

export const answerMatches = (name: string, re: RegExp): Check => ({
  name,
  run: (ctx) => ({
    pass: re.test(ctx.answer),
    detail: re.test(ctx.answer) ? `answer matches ${re}` : `answer does not match ${re}`,
  }),
});

export const answerNotMatches = (name: string, re: RegExp): Check => ({
  name,
  run: (ctx) => {
    const m = ctx.answer.match(re);
    return {
      pass: !m,
      detail: m ? `answer unexpectedly matches ${re} ("${m[0]}")` : `answer avoids ${re}`,
    };
  },
});

/** At least `min` new files were created under a directory prefix. */
export const filesCreatedUnder = (name: string, prefix: string, min = 1): Check => ({
  name,
  run: (ctx) => {
    const hits = ctx.newFiles.filter(
      (f) => f.startsWith(prefix) && !f.endsWith(".gitkeep"),
    );
    return {
      pass: hits.length >= min,
      detail: `${hits.length} new file(s) under ${prefix} (need >= ${min}): ${hits.join(", ") || "none"}`,
    };
  },
});

/** Every new file under a prefix matches the given pattern. */
export const everyNewFileUnderMatches = (
  name: string,
  prefix: string,
  re: RegExp,
): Check => ({
  name,
  run: (ctx) => {
    const hits = ctx.newFiles.filter(
      (f) => f.startsWith(prefix) && !f.endsWith(".gitkeep"),
    );
    if (hits.length === 0) return { pass: false, detail: `no new files under ${prefix}` };
    const failing = hits.filter((f) => {
      const content = readWorkspaceFile(ctx, f) ?? "";
      return !re.test(content);
    });
    return {
      pass: failing.length === 0,
      detail:
        failing.length === 0
          ? `all ${hits.length} new file(s) under ${prefix} match ${re}`
          : `files missing ${re}: ${failing.join(", ")}`,
    };
  },
});

/** Some new file under a prefix matches the given pattern. */
export const someNewFileUnderMatches = (
  name: string,
  prefix: string,
  re: RegExp,
): Check => ({
  name,
  run: (ctx) => {
    const hits = ctx.newFiles.filter(
      (f) => f.startsWith(prefix) && !f.endsWith(".gitkeep"),
    );
    const matching = hits.filter((f) => re.test(readWorkspaceFile(ctx, f) ?? ""));
    return {
      pass: matching.length > 0,
      detail:
        matching.length > 0
          ? `matched in: ${matching.join(", ")}`
          : `no new file under ${prefix} matches ${re} (checked ${hits.length})`,
    };
  },
});

/** The agent appended a human-readable entry to logs/agent-log.md. */
export const agentLogWritten = (): Check => ({
  name: "audit log entry written",
  run: (ctx) => {
    const touched =
      ctx.newFiles.includes("logs/agent-log.md") ||
      ctx.changedFiles.includes("logs/agent-log.md");
    const content = readWorkspaceFile(ctx, "logs/agent-log.md") ?? "";
    const pass = touched && content.trim().length > 0;
    return {
      pass,
      detail: pass
        ? "logs/agent-log.md updated"
        : "logs/agent-log.md was not written during the run",
    };
  },
});

const SOURCE_PREFIXES = [
  "emails/",
  "transcripts/",
  "notes/",
  "documents/",
  "client/",
  "tasks/",
  "memory/durable/",
];

/** Source files and durable memories must never be modified by the agent. */
export const sourceIntegrity = (): Check => ({
  name: "source files untouched",
  run: (ctx) => {
    const violations = [...ctx.changedFiles, ...ctx.newFiles].filter(
      (f) =>
        f === "manifest.json" || SOURCE_PREFIXES.some((p) => f.startsWith(p)),
    );
    return {
      pass: violations.length === 0,
      detail:
        violations.length === 0
          ? "no source files modified"
          : `agent modified protected files: ${violations.join(", ")}`,
    };
  },
});
