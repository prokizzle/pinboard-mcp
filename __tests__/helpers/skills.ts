import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

export const SKILLS_DIR = join(import.meta.dirname, "..", "..", "skills");

export interface Skill {
  dir: string;
  frontmatter: Record<string, unknown>;
  body: string;
}

const FRONTMATTER = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/;
const TOOL_NAME = /\bpinboard_[a-z_]+\b/g;

/** Splits a SKILL.md into its YAML frontmatter (parsed strictly) and its body. */
export function parseSkill(dir: string, text: string): Skill {
  const match = FRONTMATTER.exec(text);
  if (!match) throw new Error(`${dir}/SKILL.md has no frontmatter block`);
  const data: unknown = parse(match[1] ?? "", { strict: true, uniqueKeys: true });
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(`${dir}/SKILL.md frontmatter is not a mapping`);
  }
  return { dir, frontmatter: data as Record<string, unknown>, body: match[2] ?? "" };
}

export function skillDirs(root = SKILLS_DIR): string[] {
  return readdirSync(root)
    .filter((name) => statSync(join(root, name)).isDirectory())
    .sort();
}

export function loadSkill(dir: string, root = SKILLS_DIR): Skill {
  return parseSkill(dir, readFileSync(join(root, dir, "SKILL.md"), "utf8"));
}

/** Every `pinboard_*` tool name mentioned anywhere in the skill, including references/. */
export function toolNamesIn(text: string): string[] {
  return [...new Set(text.match(TOOL_NAME) ?? [])].sort();
}

export function skillText(dir: string, root = SKILLS_DIR): string {
  const base = join(root, dir);
  const refs = join(base, "references");
  const extra = (() => {
    try {
      return readdirSync(refs).map((f) => readFileSync(join(refs, f), "utf8"));
    } catch {
      return [];
    }
  })();
  return [readFileSync(join(base, "SKILL.md"), "utf8"), ...extra].join("\n");
}
