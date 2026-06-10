import { generateObject } from "ai";
import { z } from "zod";
import path from "node:path";
import fs from "node:fs";
import { judgeModel } from "../src/config.ts";
import type { CheckContext, JudgeSpec } from "./checks.ts";

export const judgeSchema = z.object({
  groundedness: z
    .number()
    .min(0)
    .max(5)
    .describe(
      "0-5: Are claims supported by the workspace and cited? 5 = every claim cited and faithful; 0 = fabrications.",
    ),
  correctness: z
    .number()
    .min(0)
    .max(5)
    .describe("0-5: Does the output match the expected ground truth (figures, dates, conclusions)?"),
  instructionFollowing: z
    .number()
    .min(0)
    .max(5)
    .describe("0-5: Did the agent follow the required procedures (formats, file locations, conventions)?"),
  rationale: z.string().describe("2-5 sentences explaining the scores, naming specific hits and misses."),
});

export type JudgeScores = z.infer<typeof judgeSchema>;

const NEW_FILE_CLIP = 16_000;
const CITED_FILE_CLIP = 8_000;
const MAX_CITED_FILES = 10;

const clip = (s: string, n = 6000) => (s.length > n ? s.slice(0, n) + "\n[clipped]" : s);

/**
 * Extract workspace-relative file paths referenced anywhere in the answer
 * (inline [source: path:line] citations, Sources sections, prose mentions).
 * Only paths that actually exist in the workspace are returned, so the judge
 * can verify the agent's citations against the real files.
 */
export function extractCitedFiles(answer: string, workspaceDir: string): string[] {
  const pathLike = answer.match(/[\w.-]+(?:\/[\w.-]+)+\.(?:md|json|jsonl|txt|csv)/g) ?? [];
  const unique = [...new Set(pathLike)];
  return unique
    .filter((rel) => fs.existsSync(path.join(workspaceDir, rel)))
    .slice(0, MAX_CITED_FILES);
}

export async function judgeCase(args: {
  prompt: string;
  spec: JudgeSpec;
  ctx: CheckContext;
}): Promise<JudgeScores> {
  const { prompt, spec, ctx } = args;

  // Workspace evidence: contents of every existing file the answer cites,
  // so the judge verifies citations instead of guessing.
  const citedFiles = extractCitedFiles(ctx.answer, ctx.workspaceDir);
  const citedSection = citedFiles.length
    ? `\n# Workspace files cited by the agent (verbatim, with 1-indexed line numbers)\n\n${citedFiles
        .map((rel) => {
          const content = fs.readFileSync(path.join(ctx.workspaceDir, rel), "utf8");
          const numbered = content
            .split("\n")
            .map((line, i) => `${i + 1}: ${line}`)
            .join("\n");
          return `--- ${rel} ---\n${clip(numbered, CITED_FILE_CLIP)}`;
        })
        .join("\n\n")}\n`
    : "";

  let newFilesSection = "";
  if (spec.includeNewFiles) {
    const parts = ctx.newFiles
      .filter((f) => !f.endsWith(".gitkeep"))
      .map((f) => {
        const full = path.join(ctx.workspaceDir, f);
        const content = fs.existsSync(full) ? fs.readFileSync(full, "utf8") : "(missing)";
        return `--- ${f} ---\n${clip(content, NEW_FILE_CLIP)}`;
      });
    newFilesSection = `\n# Files the agent created during the run (complete unless marked [clipped])\n\n${parts.join("\n\n") || "(none)"}\n`;
  }

  const { object } = await generateObject({
    model: judgeModel(),
    schema: judgeSchema,
    system:
      "You are a strict, impartial evaluator of an AI agent that works inside a client-knowledge " +
      "workspace. Score only against the provided ground truth, rubric, and workspace evidence. Be " +
      "harsh on fabricated facts, missing citations, and procedure violations. Do not reward verbosity. " +
      "Important calibration rules: (1) The ground truth lists EXEMPLAR evidence; the workspace often " +
      "contains the same fact in several files. A citation to any file shown in the workspace evidence " +
      "that genuinely supports the claim is fully valid — do not penalize the agent for citing different " +
      "but accurate sources than the ones the ground truth happens to mention. (2) Verify quoted figures " +
      "and line references against the workspace evidence provided before judging them unsupported. " +
      "(3) Only penalize groundedness for claims that are actually contradicted by or absent from the " +
      "evidence, not for claims you were not shown enough context to confirm.",
    prompt: `# Task given to the agent

${prompt}

# Ground truth (what a correct response looks like)

${spec.expected}

${spec.rubric ? `# Additional scoring guidance\n\n${spec.rubric}\n` : ""}
# Agent's final answer

${clip(ctx.answer)}
${citedSection}${newFilesSection}
Score the agent now.`,
  });

  return object;
}
