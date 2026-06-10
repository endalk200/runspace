import { openai } from "@ai-sdk/openai";

export const AGENT_MODEL_ID = process.env.RUNSPACE_MODEL ?? "gpt-5.2";
export const JUDGE_MODEL_ID = process.env.RUNSPACE_JUDGE_MODEL ?? "gpt-5.2";

export const agentModel = () => openai(AGENT_MODEL_ID);
export const judgeModel = () => openai(JUDGE_MODEL_ID);

/** Maximum number of agent loop steps before forced stop. */
export const MAX_STEPS = 40;

/** Maximum bytes returned from a single file read or bash invocation. */
export const MAX_TOOL_OUTPUT_BYTES = 48_000;

/** Bash tool timeout in milliseconds. */
export const BASH_TIMEOUT_MS = 30_000;

/** Per-step LLM call timeout in milliseconds (a hung step fails fast and retries). */
export const STEP_TIMEOUT_MS = 120_000;

/** Retries per LLM call on transient failures (timeouts, rate limits). */
export const MAX_RETRIES = 3;
