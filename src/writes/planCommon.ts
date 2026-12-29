import type { Change } from "./confirm.js";

export interface PreviewEntry {
  url: string;
  before?: unknown;
  after?: unknown;
}

export interface Plan {
  change: Change;
  affected: number;
  preview: PreviewEntry[];
  notFound: string[];
  refused: Array<{ url: string; reason: string }>;
}

export class PlanError extends Error {
  override name = "PlanError";
}

export const MAX_TAG_LENGTH = 255;
export const MAX_TAGS = 100;
export const MAX_TITLE = 255;
export const MAX_EXTENDED = 65536;

export function validateTag(tag: string): string | null {
  if (tag.length === 0) return "Tags cannot be empty.";
  if (/,/.test(tag)) return `Tag "${tag}" cannot contain a comma.`;
  if (/\s/.test(tag)) return `Tag "${tag}" cannot contain whitespace.`;
  if (tag.length > MAX_TAG_LENGTH) return `Tag "${tag.slice(0, 20)}..." is longer than 255 characters.`;
  return null;
}

export function assertTags(tags: readonly string[]): void {
  if (tags.length > MAX_TAGS) throw new PlanError(`A bookmark can have at most ${MAX_TAGS} tags.`);
  const error = tags.map(validateTag).find((e) => e !== null);
  if (error) throw new PlanError(error);
}

export function emptyPlan(tool: string): Plan {
  return { change: { tool, ops: [] }, affected: 0, preview: [], notFound: [], refused: [] };
}

export function uniqueTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  return tags.filter((t) => {
    const key = t.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
