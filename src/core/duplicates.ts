import type { Bookmark } from "../pinboard/types.js";
import { normalizeUrl } from "./url.js";

function byTimeAsc(a: Bookmark, b: Bookmark): number {
  return a.time.localeCompare(b.time);
}

function newest(group: Bookmark[]): string {
  return group.at(-1)?.time ?? "";
}

/** Groups of two or more bookmarks whose normalized URLs match; oldest first inside a group. */
export function findDuplicates(posts: readonly Bookmark[]): Bookmark[][] {
  const groups = new Map<string, Bookmark[]>();
  for (const post of posts) {
    const key = normalizeUrl(post.url);
    groups.set(key, [...(groups.get(key) ?? []), post]);
  }
  return [...groups.values()]
    .filter((group) => group.length > 1)
    .map((group) => [...group].sort(byTimeAsc))
    .sort((a, b) => newest(b).localeCompare(newest(a)));
}
