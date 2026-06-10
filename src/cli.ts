#!/usr/bin/env bun
/**
 * Run the Runspace agent against a workspace.
 *
 *   bun run src/cli.ts --workspace workspaces/jordan-household "What is the client's risk tolerance?"
 *   bun run agent -- --workspace workspaces/jordan-household "Draft a meeting prep brief"
 */
import { parseArgs } from "node:util";
import { createRunspaceAgent } from "./agent.ts";
import { AGENT_MODEL_ID } from "./config.ts";

const { values, positionals } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    workspace: { type: "string", short: "w", default: "workspaces/carter-household" },
    quiet: { type: "boolean", short: "q", default: false },
  },
  allowPositionals: true,
});

const prompt = positionals.join(" ").trim();
if (!prompt) {
  console.error('Usage: bun run agent -- [--workspace <dir>] "<task for the agent>"');
  process.exit(1);
}
if (!process.env.OPENAI_API_KEY) {
  console.error("OPENAI_API_KEY is not set. Copy .env.example to .env and add your key.");
  process.exit(1);
}

const { agent, workspace } = createRunspaceAgent({
  workspaceDir: values.workspace!,
  onStepFinish: values.quiet
    ? undefined
    : (step) => {
        for (const call of step.toolCalls) {
          const input = JSON.stringify(call.input);
          console.error(
            `  → ${call.toolName}(${input.length > 120 ? input.slice(0, 120) + "…" : input})`,
          );
        }
      },
});

console.error(`runspace: model=${AGENT_MODEL_ID} workspace=${workspace.root}`);
console.error(`task: ${prompt}\n`);

const start = Date.now();
const result = await agent.generate({ prompt });
const seconds = ((Date.now() - start) / 1000).toFixed(1);

console.log("\n" + result.text + "\n");
console.error(
  `done in ${seconds}s · ${result.steps.length} steps · ` +
    `${result.totalUsage.inputTokens ?? 0} in / ${result.totalUsage.outputTokens ?? 0} out tokens`,
);
