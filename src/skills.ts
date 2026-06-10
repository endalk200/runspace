import fs from "node:fs";
import path from "node:path";

/**
 * Skills are reusable instruction packs that teach the agent *how* to do
 * things (cite sources, manage memory, write artifacts, log its work).
 *
 * Each skill lives at skills/<name>/SKILL.md with YAML-ish frontmatter:
 *
 *   ---
 *   name: answering-with-citations
 *   description: How to answer questions grounded in workspace files.
 *   ---
 *   ...markdown body...
 *
 * The agent's system prompt only contains the skill names + descriptions.
 * The full body is loaded on demand via the `skill` tool, keeping the
 * context window lean (progressive disclosure).
 */
export interface Skill {
  name: string;
  description: string;
  body: string;
  filePath: string;
}

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

export function parseSkillFile(filePath: string): Skill {
  const raw = fs.readFileSync(filePath, "utf8");
  const match = raw.match(FRONTMATTER_RE);
  if (!match) {
    throw new Error(`Skill file missing frontmatter: ${filePath}`);
  }
  const meta: Record<string, string> = {};
  for (const line of match[1]!.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    meta[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  if (!meta.name || !meta.description) {
    throw new Error(`Skill frontmatter must include name and description: ${filePath}`);
  }
  return {
    name: meta.name,
    description: meta.description,
    body: raw.slice(match[0].length).trim(),
    filePath,
  };
}

export function loadSkills(skillsDir: string): Skill[] {
  if (!fs.existsSync(skillsDir)) return [];
  const skills: Skill[] = [];
  for (const entry of fs.readdirSync(skillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const skillFile = path.join(skillsDir, entry.name, "SKILL.md");
    if (fs.existsSync(skillFile)) skills.push(parseSkillFile(skillFile));
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

/** Render the skills index that is embedded in the system prompt. */
export function renderSkillsIndex(skills: Skill[]): string {
  if (skills.length === 0) return "(no skills installed)";
  return skills
    .map((s) => `- ${s.name}: ${s.description}`)
    .join("\n");
}
