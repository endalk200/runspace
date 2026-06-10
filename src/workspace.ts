import path from "node:path";
import fs from "node:fs";

/**
 * A Runspace workspace: a directory that acts as the agent's entire world.
 * All file tools are sandboxed to this directory.
 */
export interface Workspace {
  /** Absolute path to the workspace root. */
  root: string;
  /** Resolve a workspace-relative path, refusing escapes outside the root. */
  resolve(relativePath: string): string;
}

export class WorkspaceEscapeError extends Error {
  constructor(requested: string) {
    super(
      `Path "${requested}" resolves outside the workspace. ` +
        `Only paths inside the workspace are allowed.`,
    );
    this.name = "WorkspaceEscapeError";
  }
}

export function openWorkspace(rootDir: string): Workspace {
  const root = path.resolve(rootDir);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error(`Workspace directory does not exist: ${root}`);
  }
  return {
    root,
    resolve(relativePath: string): string {
      const cleaned = relativePath.replace(/^\/+/, "");
      const resolved = path.resolve(root, cleaned);
      if (resolved !== root && !resolved.startsWith(root + path.sep)) {
        throw new WorkspaceEscapeError(relativePath);
      }
      return resolved;
    },
  };
}

/** Recursively list workspace files as relative paths (sorted, dirs excluded). */
export function listWorkspaceFiles(ws: Workspace, subdir = "."): string[] {
  const base = ws.resolve(subdir);
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(path.relative(ws.root, full));
    }
  };
  walk(base);
  return out.sort();
}
