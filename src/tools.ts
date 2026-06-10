import { tool } from "ai";
import { z } from "zod";
import fs from "node:fs";
import path from "node:path";
import { BASH_TIMEOUT_MS, MAX_TOOL_OUTPUT_BYTES } from "./config.ts";
import { listWorkspaceFiles, type Workspace } from "./workspace.ts";
import type { Skill } from "./skills.ts";

function truncate(text: string, limit = MAX_TOOL_OUTPUT_BYTES): string {
  if (Buffer.byteLength(text, "utf8") <= limit) return text;
  return (
    Buffer.from(text, "utf8").subarray(0, limit).toString("utf8") +
    `\n\n[output truncated at ${limit} bytes]`
  );
}

/**
 * Every tool invocation is appended to logs/tool-calls.jsonl inside the
 * workspace. This makes the workspace itself the audit surface: a human can
 * replay exactly what the agent read, wrote, and executed.
 */
function auditLog(ws: Workspace, record: Record<string, unknown>) {
  try {
    const logDir = ws.resolve("logs");
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(
      path.join(logDir, "tool-calls.jsonl"),
      JSON.stringify({ at: new Date().toISOString(), ...record }) + "\n",
    );
  } catch {
    // Auditing must never break the agent loop.
  }
}

export function createTools(ws: Workspace, skills: Skill[]) {
  const readFile = tool({
    description:
      "Read a file from the workspace. Returns the file content with " +
      "1-indexed line numbers so you can cite exact lines. " +
      "Paths are relative to the workspace root.",
    inputSchema: z.object({
      path: z.string().describe("Workspace-relative file path, e.g. 'emails/2026-04-02-college-funding.md'"),
    }),
    execute: async ({ path: relPath }) => {
      auditLog(ws, { tool: "readFile", path: relPath });
      let full: string;
      try {
        full = ws.resolve(relPath);
      } catch (err) {
        return { error: (err as Error).message };
      }
      if (!fs.existsSync(full)) {
        return { error: `File not found: ${relPath}` };
      }
      if (fs.statSync(full).isDirectory()) {
        return {
          error: `${relPath} is a directory. Use listFiles to inspect it.`,
        };
      }
      const raw = fs.readFileSync(full, "utf8");
      const numbered = raw
        .split("\n")
        .map((line, i) => `${i + 1}: ${line}`)
        .join("\n");
      return { path: relPath, content: truncate(numbered) };
    },
  });

  const writeFile = tool({
    description:
      "Write a file inside the workspace (creates parent directories). " +
      "Use this for artifacts, memory files, and log entries. " +
      "Overwrites the file if it exists; set append=true to append instead.",
    inputSchema: z.object({
      path: z.string().describe("Workspace-relative file path to write"),
      content: z.string().describe("Full file content (or content to append)"),
      append: z
        .boolean()
        .optional()
        .describe("Append to the file instead of overwriting. Default false."),
    }),
    execute: async ({ path: relPath, content, append }) => {
      auditLog(ws, {
        tool: "writeFile",
        path: relPath,
        append: append ?? false,
        bytes: Buffer.byteLength(content, "utf8"),
      });
      let full: string;
      try {
        full = ws.resolve(relPath);
      } catch (err) {
        return { error: (err as Error).message };
      }
      fs.mkdirSync(path.dirname(full), { recursive: true });
      if (append) fs.appendFileSync(full, content);
      else fs.writeFileSync(full, content);
      return {
        ok: true,
        path: relPath,
        bytesWritten: Buffer.byteLength(content, "utf8"),
        mode: append ? "append" : "overwrite",
      };
    },
  });

  const listFiles = tool({
    description:
      "List all files in the workspace (or a subdirectory) as relative paths. " +
      "Cheap way to orient yourself before reading files.",
    inputSchema: z.object({
      dir: z
        .string()
        .optional()
        .describe("Workspace-relative directory. Defaults to the workspace root."),
    }),
    execute: async ({ dir }) => {
      auditLog(ws, { tool: "listFiles", dir: dir ?? "." });
      try {
        return { files: listWorkspaceFiles(ws, dir ?? ".") };
      } catch (err) {
        return { error: (err as Error).message };
      }
    },
  });

  const bash = tool({
    description:
      "Run a shell command with the workspace root as the working directory. " +
      "Useful for searching (grep -rn, rg), counting, diffing, and inspecting " +
      "structure (find, wc, head). The command runs sandboxed in the workspace; " +
      "do not attempt to access files outside it. Network access is not available.",
    inputSchema: z.object({
      command: z.string().describe("Shell command to execute, e.g. \"grep -rn '529' emails transcripts\""),
    }),
    execute: async ({ command }) => {
      auditLog(ws, { tool: "bash", command });
      const proc = Bun.spawn(["bash", "-c", command], {
        cwd: ws.root,
        stdout: "pipe",
        stderr: "pipe",
        env: { PATH: process.env.PATH ?? "", HOME: ws.root },
      });
      const timer = setTimeout(() => proc.kill(), BASH_TIMEOUT_MS);
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      clearTimeout(timer);
      return {
        exitCode,
        stdout: truncate(stdout),
        stderr: truncate(stderr),
      };
    },
  });

  const skillByName = new Map(skills.map((s) => [s.name, s]));
  const skillTool = tool({
    description:
      "Load the full instructions for one of the available skills listed in " +
      "your system prompt. Load a skill BEFORE doing the kind of work it " +
      "covers, and follow its instructions exactly.",
    inputSchema: z.object({
      name: z.string().describe("Skill name exactly as listed in <available_skills>"),
    }),
    execute: async ({ name }) => {
      auditLog(ws, { tool: "skill", name });
      const skill = skillByName.get(name);
      if (!skill) {
        return {
          error: `Unknown skill "${name}". Available: ${[...skillByName.keys()].join(", ")}`,
        };
      }
      return { name: skill.name, instructions: skill.body };
    },
  });

  return { readFile, writeFile, listFiles, bash, skill: skillTool };
}
