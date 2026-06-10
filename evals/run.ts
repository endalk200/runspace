#!/usr/bin/env bun
/**
 * Runspace eval runner.
 *
 *   bun run eval                          # all cases
 *   bun run eval -- --case fact-529-contribution
 *   bun run eval -- --skip-judge          # deterministic checks only
 *
 * Each case gets a pristine copy of the workspace under .runs/<run-id>/<case>/workspace.
 * After the agent finishes we diff the copy against the original to find what it
 * wrote, run deterministic checks, and (optionally) score with an LLM judge.
 */
import { parseArgs } from "node:util";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRunspaceAgent } from "../src/agent.ts";
import { AGENT_MODEL_ID, JUDGE_MODEL_ID } from "../src/config.ts";
import { cases } from "./cases.ts";
import type { CheckContext, CheckResult, EvalCase } from "./checks.ts";
import { judgeCase, type JudgeScores } from "./judge.ts";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    case: { type: "string", short: "c" },
    workspace: { type: "string", short: "w", default: "workspaces/carter-household" },
    "skip-judge": { type: "boolean", default: false },
  },
});

if (!process.env.OPENAI_API_KEY) {
  console.error("OPENAI_API_KEY is not set. Copy .env.example to .env and add your key.");
  process.exit(1);
}

const selected = values.case ? cases.filter((c) => c.id === values.case) : cases;
if (selected.length === 0) {
  console.error(`No case named "${values.case}". Available: ${cases.map((c) => c.id).join(", ")}`);
  process.exit(1);
}

const repoRoot = path.resolve(import.meta.dir, "..");
const sourceWorkspace = path.resolve(repoRoot, values.workspace!);
const runId = new Date().toISOString().replace(/[:.]/g, "-");
const runRoot = path.join(repoRoot, ".runs", runId);

function snapshot(dir: string): Map<string, string> {
  const hashes = new Map<string, string>();
  const walk = (d: string) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        hashes.set(
          path.relative(dir, full),
          crypto.createHash("sha256").update(fs.readFileSync(full)).digest("hex"),
        );
      }
    }
  };
  walk(dir);
  return hashes;
}

interface CaseReport {
  id: string;
  description: string;
  durationSeconds: number;
  steps: number;
  toolCalls: Record<string, number>;
  answer: string;
  newFiles: string[];
  changedFiles: string[];
  checks: CheckResult[];
  checksPassed: number;
  checksTotal: number;
  judge: JudgeScores | null;
  error?: string;
}

/**
 * Directories the agent writes into. They are reset to empty in every
 * per-case copy so leftovers from manual agent runs against the source
 * workspace (old logs, artifacts, candidate memories) cannot contaminate
 * eval results.
 */
const MUTABLE_DIRS = ["logs", "artifacts", "memory/candidates"];

function resetMutableDirs(workspaceDir: string) {
  for (const dir of MUTABLE_DIRS) {
    const full = path.join(workspaceDir, dir);
    fs.rmSync(full, { recursive: true, force: true });
    fs.mkdirSync(full, { recursive: true });
  }
}

async function runCase(evalCase: EvalCase): Promise<CaseReport> {
  const caseDir = path.join(runRoot, evalCase.id);
  const workspaceDir = path.join(caseDir, "workspace");
  fs.mkdirSync(caseDir, { recursive: true });
  fs.cpSync(sourceWorkspace, workspaceDir, { recursive: true });
  resetMutableDirs(workspaceDir);

  const before = snapshot(workspaceDir);
  const toolCalls: Record<string, number> = {};
  let stepsSeen = 0;

  const { agent } = createRunspaceAgent({
    workspaceDir,
    onStepFinish: (step) => {
      stepsSeen += 1;
      for (const call of step.toolCalls) {
        toolCalls[call.toolName] = (toolCalls[call.toolName] ?? 0) + 1;
        const input = JSON.stringify(call.input);
        console.error(
          `    → ${call.toolName}(${input.length > 100 ? input.slice(0, 100) + "…" : input})`,
        );
      }
    },
  });

  const start = Date.now();
  let answer = "";
  let steps = 0;
  let error: string | undefined;
  try {
    const result = await agent.generate({ prompt: evalCase.prompt });
    answer = result.text;
    steps = result.steps.length;
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
    // Preserve what we know about the partial run instead of reporting 0 steps.
    steps = stepsSeen;
    answer = `[agent run aborted after ${stepsSeen} step(s) before producing a final answer: ${error}]`;
  }
  const durationSeconds = (Date.now() - start) / 1000;

  const after = snapshot(workspaceDir);
  const newFiles: string[] = [];
  const changedFiles: string[] = [];
  for (const [rel, hash] of after) {
    // The automatic tool-call audit log is infrastructure, not agent output.
    if (rel === "logs/tool-calls.jsonl") continue;
    if (!before.has(rel)) newFiles.push(rel);
    else if (before.get(rel) !== hash) changedFiles.push(rel);
  }

  const ctx: CheckContext = { answer, workspaceDir, newFiles, changedFiles };
  const checks: CheckResult[] = evalCase.checks.map((check) => {
    try {
      const { pass, detail } = check.run(ctx);
      return { name: check.name, pass, detail };
    } catch (err) {
      return { name: check.name, pass: false, detail: `check threw: ${err}` };
    }
  });

  let judge: JudgeScores | null = null;
  // Judge complete runs always; judge aborted runs only if the agent still
  // produced file output worth scoring (e.g. timed out after writing files).
  const judgeable = !error || newFiles.length > 0;
  if (!values["skip-judge"] && judgeable) {
    try {
      judge = await judgeCase({ prompt: evalCase.prompt, spec: evalCase.judge, ctx });
    } catch (err) {
      console.error(`    judge failed: ${err}`);
    }
  }

  fs.writeFileSync(path.join(caseDir, "answer.md"), answer);

  return {
    id: evalCase.id,
    description: evalCase.description,
    durationSeconds,
    steps,
    toolCalls,
    answer,
    newFiles,
    changedFiles,
    checks,
    checksPassed: checks.filter((c) => c.pass).length,
    checksTotal: checks.length,
    judge,
    error,
  };
}

// ---------------------------------------------------------------------------

console.error(`runspace evals · model=${AGENT_MODEL_ID} judge=${JUDGE_MODEL_ID}`);
console.error(`workspace: ${sourceWorkspace}`);
console.error(`run dir:   ${runRoot}\n`);

const reports: CaseReport[] = [];
for (const evalCase of selected) {
  console.error(`▶ ${evalCase.id} — ${evalCase.description}`);
  const report = await runCase(evalCase);
  reports.push(report);
  const judgeStr = report.judge
    ? ` · judge G${report.judge.groundedness}/C${report.judge.correctness}/I${report.judge.instructionFollowing}`
    : "";
  console.error(
    `  ${report.error ? "✗ ERROR: " + report.error : `checks ${report.checksPassed}/${report.checksTotal}${judgeStr} · ${report.steps} steps · ${report.durationSeconds.toFixed(1)}s`}\n`,
  );
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

const pad = (s: string, n: number) => s.padEnd(n);
console.log("\n=== Runspace eval report ===\n");
console.log(
  pad("case", 26) + pad("checks", 10) + pad("ground", 8) + pad("correct", 9) + pad("follow", 8) + "time",
);
console.log("-".repeat(70));
for (const r of reports) {
  const j = r.judge;
  console.log(
    pad(r.id, 26) +
      pad(`${r.checksPassed}/${r.checksTotal}`, 10) +
      pad(j ? j.groundedness.toFixed(1) : "-", 8) +
      pad(j ? j.correctness.toFixed(1) : "-", 9) +
      pad(j ? j.instructionFollowing.toFixed(1) : "-", 8) +
      `${r.durationSeconds.toFixed(0)}s`,
  );
  for (const c of r.checks.filter((c) => !c.pass)) {
    console.log(`  ✗ ${c.name}: ${c.detail}`);
  }
  if (j) console.log(`  ⚖ ${j.rationale}`);
}

const totalChecks = reports.reduce((n, r) => n + r.checksTotal, 0);
const passedChecks = reports.reduce((n, r) => n + r.checksPassed, 0);
const judged = reports.filter((r) => r.judge);
const avg = (f: (j: JudgeScores) => number) =>
  judged.length ? judged.reduce((n, r) => n + f(r.judge!), 0) / judged.length : null;

console.log("-".repeat(70));
console.log(
  `totals: checks ${passedChecks}/${totalChecks}` +
    (judged.length
      ? ` · avg groundedness ${avg((j) => j.groundedness)!.toFixed(2)}/5` +
        ` · correctness ${avg((j) => j.correctness)!.toFixed(2)}/5` +
        ` · instruction-following ${avg((j) => j.instructionFollowing)!.toFixed(2)}/5`
      : ""),
);

fs.writeFileSync(path.join(runRoot, "report.json"), JSON.stringify(reports, null, 2));
console.log(`\nfull report: ${path.relative(repoRoot, path.join(runRoot, "report.json"))}`);

process.exit(passedChecks === totalChecks ? 0 : 1);
