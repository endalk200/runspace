import { ToolLoopAgent, stepCountIs } from "ai";
import path from "node:path";
import { agentModel, MAX_RETRIES, MAX_STEPS, STEP_TIMEOUT_MS } from "./config.ts";
import { openWorkspace } from "./workspace.ts";
import { loadSkills } from "./skills.ts";
import { createTools } from "./tools.ts";
import { buildSystemPrompt } from "./prompt.ts";

export const SKILLS_DIR = path.join(import.meta.dir, "..", "skills");

export interface AgentStepInfo {
  toolCalls: Array<{ toolName: string; input: unknown }>;
}

export interface CreateAgentOptions {
  /** Path to the client workspace directory the agent operates in. */
  workspaceDir: string;
  /** Override the skills directory (defaults to <repo>/skills). */
  skillsDir?: string;
  /** Called after every agent step; useful for progress output. */
  onStepFinish?: (step: AgentStepInfo) => void;
}

export function createRunspaceAgent(options: CreateAgentOptions) {
  const workspace = openWorkspace(options.workspaceDir);
  const skills = loadSkills(options.skillsDir ?? SKILLS_DIR);
  const tools = createTools(workspace, skills);

  const agent = new ToolLoopAgent({
    model: agentModel(),
    instructions: buildSystemPrompt(skills),
    tools,
    stopWhen: stepCountIs(MAX_STEPS),
    maxRetries: MAX_RETRIES,
    timeout: { stepMs: STEP_TIMEOUT_MS },
    onStepFinish: (step) => {
      options.onStepFinish?.({
        toolCalls: step.toolCalls.map((c) => ({ toolName: c.toolName, input: c.input })),
      });
    },
  });

  return { agent, workspace, skills };
}
