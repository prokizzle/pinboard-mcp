import { normalizeUrl } from "../core/url.js";
import { type Bookmark, toAddParams } from "../pinboard/types.js";
import type { Op } from "./confirm.js";
import {
  assertTags,
  emptyPlan,
  MAX_EXTENDED,
  MAX_TAGS,
  MAX_TITLE,
  type Plan,
  PlanError,
  type PreviewEntry,
  uniqueTags,
} from "./planCommon.js";

function unique(values: readonly string[]): string[] {
  return [...new Set(values.map((v) => v.trim()))];
}

function findExact(posts: readonly Bookmark[], url: string): Bookmark | undefined {
  return posts.find((p) => p.url === url);
}

interface Edit {
  url: string;
  op: Op;
  preview: PreviewEntry;
}

/** Applies `edit` to each URL's bookmark; URLs not in the cache are reported, unchanged bookmarks skipped. */
function planEdits(
  tool: string,
  posts: readonly Bookmark[],
  urls: readonly string[],
  edit: (b: Bookmark) => Edit | null,
): Plan {
  const results = unique(urls).map((url) => {
    const post = findExact(posts, url);
    return { url, edit: post ? edit(post) : null, missing: !post };
  });
  const edits = results.flatMap((r) => (r.edit ? [r.edit] : []));
  return {
    change: { tool, ops: edits.map((e) => e.op) },
    affected: edits.length,
    preview: edits.map((e) => e.preview),
    notFound: results.filter((r) => r.missing).map((r) => r.url),
    refused: [],
  };
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function retagList(current: readonly string[], args: { set?: string[]; add?: string[]; remove?: string[] }): string[] {
  if (args.set) return uniqueTags(args.set);
  const removed = new Set((args.remove ?? []).map((t) => t.toLowerCase()));
  const kept = current.filter((t) => !removed.has(t.toLowerCase()));
  return uniqueTags([...kept, ...(args.add ?? [])]);
}

export function planRetag(
  posts: readonly Bookmark[],
  args: { urls: string[]; set?: string[]; add?: string[]; remove?: string[] },
): Plan {
  const hasAddRemove = (args.add?.length ?? 0) > 0 || (args.remove?.length ?? 0) > 0;
  if (args.set && hasAddRemove) throw new PlanError("Use either set or add/remove, not both.");
  if (!args.set && !hasAddRemove) throw new PlanError("Give set, add or remove.");
  assertTags([...(args.set ?? []), ...(args.add ?? []), ...(args.remove ?? [])].slice(0, MAX_TAGS));
  return planEdits("pinboard_retag", posts, args.urls, (post) => {
    const tags = retagList(post.tags, args);
    if (sameList(tags, post.tags)) return null;
    assertTags(tags);
    return {
      url: post.url,
      op: { kind: "add", params: toAddParams({ ...post, tags }, true) },
      preview: { url: post.url, before: { tags: post.tags }, after: { tags } },
    };
  });
}

export function planSetRead(posts: readonly Bookmark[], args: { urls: string[]; read: boolean }): Plan {
  const unread = !args.read;
  return planEdits("pinboard_set_read", posts, args.urls, (post) => {
    if (post.unread === unread) return null;
    return {
      url: post.url,
      op: { kind: "add", params: toAddParams({ ...post, unread }, true) },
      preview: { url: post.url, before: { unread: post.unread }, after: { unread } },
    };
  });
}

export function summary(b: Bookmark): { title: string; tags: string[]; unread: boolean; shared: boolean } {
  return { title: b.title, tags: b.tags, unread: b.unread, shared: b.shared };
}

export function planDelete(posts: readonly Bookmark[], args: { urls: string[] }): Plan {
  const plan = planEdits("pinboard_delete", posts, args.urls, (post) => ({
    url: post.url,
    op: { kind: "delete", url: post.url },
    preview: { url: post.url, before: summary(post) },
  }));
  const nearMisses = plan.notFound.map((url) => {
    const key = normalizeUrl(url);
    return { url, near: posts.find((p) => normalizeUrl(p.url) === key) };
  });
  return {
    ...plan,
    notFound: nearMisses.filter((n) => !n.near).map((n) => n.url),
    refused: nearMisses.flatMap((n) =>
      n.near
        ? [{ url: n.url, reason: `No exact match. The closest bookmark is ${n.near.url}; deletes need the exact URL.` }]
        : [],
    ),
  };
}

export interface AddArgs {
  url: string;
  title: string;
  description?: string;
  tags?: string[];
  unread?: boolean;
  shared?: boolean;
  replace: boolean;
}

function addParams(args: AddArgs, existing: Bookmark | undefined): Record<string, string> {
  const shared = args.shared ?? existing?.shared;
  const unread = args.unread ?? existing?.unread ?? false;
  const optional: Record<string, string> = {
    ...(existing ? { dt: existing.time } : {}),
    ...(shared === undefined ? {} : { shared: shared ? "yes" : "no" }),
  };
  return {
    url: args.url,
    description: args.title.slice(0, MAX_TITLE),
    extended: (args.description ?? "").slice(0, MAX_EXTENDED),
    tags: uniqueTags(args.tags ?? []).join(" "),
    toread: unread ? "yes" : "no",
    replace: args.replace ? "yes" : "no",
    ...optional,
  };
}

export function planAdd(posts: readonly Bookmark[], args: AddArgs): Plan {
  if (!URL.canParse(args.url)) throw new PlanError(`"${args.url}" is not a valid URL.`);
  assertTags(args.tags ?? []);
  const existing = findExact(posts, args.url);
  const plan = emptyPlan("pinboard_add");
  if (existing && !args.replace) {
    return {
      ...plan,
      refused: [{ url: args.url, reason: "This URL is already bookmarked. Pass replace: true to overwrite it." }],
    };
  }
  const params = addParams(args, existing);
  return {
    ...plan,
    change: { tool: "pinboard_add", ops: [{ kind: "add", params }] },
    affected: 1,
    preview: [{ url: args.url, before: existing ? summary(existing) : undefined, after: params }],
  };
}

export type { Plan, PreviewEntry } from "./planCommon.js";
export { PlanError, validateTag } from "./planCommon.js";
export { planMergeTags, planRenameTag } from "./tagPlan.js";
