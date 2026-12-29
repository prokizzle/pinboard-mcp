import type { Bookmark } from "../pinboard/types.js";
import type { Op } from "./confirm.js";
import { assertTags, emptyPlan, type Plan, PlanError, type PreviewEntry } from "./planCommon.js";

const MAX_PREVIEW = 50;

function carrying(posts: readonly Bookmark[], tag: string): Bookmark[] {
  const key = tag.toLowerCase();
  return posts.filter((p) => p.tags.some((t) => t.toLowerCase() === key));
}

export function renamedTags(tags: readonly string[], from: readonly string[], to: string): string[] {
  const keys = new Set(from.map((t) => t.toLowerCase()));
  const replaced = tags.map((t) => (keys.has(t.toLowerCase()) ? to : t));
  return replaced.filter((t, i) => replaced.findIndex((u) => u.toLowerCase() === t.toLowerCase()) === i);
}

function preview(posts: readonly Bookmark[], from: readonly string[], to: string): PreviewEntry[] {
  return posts.slice(0, MAX_PREVIEW).map((p) => ({
    url: p.url,
    before: { tags: p.tags },
    after: { tags: renamedTags(p.tags, from, to) },
  }));
}

function buildTagPlan(tool: string, posts: readonly Bookmark[], from: readonly string[], into: string): Plan {
  const sources = from.map((tag) => ({ tag, posts: carrying(posts, tag) }));
  const used = sources.filter((s) => s.posts.length > 0);
  const ops: Op[] = used.map((s) => ({ kind: "rename", from: s.tag, to: into }));
  const affectedPosts = [...new Set(used.flatMap((s) => s.posts))];
  return {
    ...emptyPlan(tool),
    change: { tool, ops },
    affected: affectedPosts.length,
    preview: preview(affectedPosts, from, into),
    notFound: sources.filter((s) => s.posts.length === 0).map((s) => s.tag),
  };
}

export function planRenameTag(posts: readonly Bookmark[], args: { from: string; to: string }): Plan {
  assertTags([args.from, args.to]);
  if (args.from === args.to) throw new PlanError("The new tag name is the same as the old one.");
  return buildTagPlan("pinboard_rename_tag", posts, [args.from], args.to);
}

export function planMergeTags(posts: readonly Bookmark[], args: { from: string[]; into: string }): Plan {
  assertTags([...args.from, args.into]);
  const sources = [...new Set(args.from)].filter((tag) => tag !== args.into);
  if (sources.length === 0) throw new PlanError("Give at least one tag to merge that differs from the target tag.");
  return buildTagPlan("pinboard_merge_tags", posts, sources, args.into);
}
