import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import { findDuplicates } from "../core/duplicates.js";
import { listByTag, recent, searchBookmarks } from "../core/search.js";
import { normalizeUrl } from "../core/url.js";
import { cacheInfo, defineTool, READ_ANNOTATIONS } from "./define.js";
import type { Deps } from "./deps.js";
import { registerNetworkReadTools } from "./readNet.js";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

function compareName(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function registerSearch(server: McpServer, deps: Deps): void {
  const input = z.object({
    query: z.string().optional().describe("Words that must all appear in the title, description, URL or tags"),
    tags: z.array(z.string()).optional().describe("Tags that must all be present (case-insensitive)"),
    untagged: z.boolean().optional().describe("Only bookmarks with no tags"),
    unread: z.boolean().optional().describe("true: only unread; false: only read"),
    from: date.optional().describe("Earliest date, inclusive, UTC (YYYY-MM-DD)"),
    to: date.optional().describe("Latest date, inclusive, UTC (YYYY-MM-DD)"),
    limit: z.number().int().min(1).max(100).default(20),
    offset: z.number().int().min(0).default(0),
  });
  const description = "Search your Pinboard bookmarks. Newest first.";
  const spec = {
    name: "pinboard_search",
    title: "Search bookmarks",
    description,
    input,
    annotations: READ_ANNOTATIONS,
  };
  defineTool(server, deps, spec, async (args) => {
    const view = await deps.cache.get();
    return { ...searchBookmarks(view.posts, args), cache: cacheInfo(view) };
  });
}

function registerListByTag(server: McpServer, deps: Deps): void {
  const input = z.object({ tag: z.string().min(1), limit: z.number().int().min(1).max(100).default(50) });
  const spec = {
    name: "pinboard_list_by_tag",
    title: "List bookmarks with a tag",
    description: "List bookmarks carrying an exact tag (case-insensitive). Newest first.",
    input,
    annotations: READ_ANNOTATIONS,
  };
  defineTool(server, deps, spec, async ({ tag, limit }) => {
    const view = await deps.cache.get();
    return { tag, results: listByTag(view.posts, tag, limit), cache: cacheInfo(view) };
  });
}

function registerRecent(server: McpServer, deps: Deps): void {
  const input = z.object({ count: z.number().int().min(1).max(100).default(15), unread: z.boolean().optional() });
  const spec = {
    name: "pinboard_recent",
    title: "Recent bookmarks",
    description: "The most recent bookmarks, optionally only unread (or only read) ones.",
    input,
    annotations: READ_ANNOTATIONS,
  };
  defineTool(server, deps, spec, async ({ count, unread }) => {
    const view = await deps.cache.get();
    return { results: recent(view.posts, count, unread), cache: cacheInfo(view) };
  });
}

function registerTags(server: McpServer, deps: Deps): void {
  const input = z.object({
    sort: z.enum(["count", "name"]).default("count"),
    minCount: z.number().int().min(1).optional(),
    limit: z.number().int().min(1).max(2000).default(200),
  });
  const spec = {
    name: "pinboard_tags",
    title: "List tags",
    description: "Your tags with how many bookmarks use each.",
    input,
    annotations: READ_ANNOTATIONS,
  };
  defineTool(server, deps, spec, async ({ sort, minCount, limit }) => {
    const counts = await deps.client.tags();
    const tags = Object.entries(counts)
      .map(([tag, count]) => ({ tag, count }))
      .filter((t) => minCount === undefined || t.count >= minCount)
      .sort((a, b) => (sort === "name" ? compareName(a.tag, b.tag) : b.count - a.count || compareName(a.tag, b.tag)));
    return { total: tags.length, tags: tags.slice(0, limit) };
  });
}

function registerDuplicates(server: McpServer, deps: Deps): void {
  const input = z.object({ limit: z.number().int().min(1).max(500).default(50) });
  const spec = {
    name: "pinboard_find_duplicates",
    title: "Find duplicate bookmarks",
    description:
      "Group bookmarks whose URLs match after normalization (scheme, www, trailing slash, tracking parameters and fragments ignored). Oldest first inside a group.",
    input,
    annotations: READ_ANNOTATIONS,
  };
  defineTool(server, deps, spec, async ({ limit }) => {
    const view = await deps.cache.get();
    const groups = findDuplicates(view.posts);
    return {
      totalGroups: groups.length,
      groups: groups.slice(0, limit).map((bookmarks) => ({ key: normalizeUrl(bookmarks[0]?.url ?? ""), bookmarks })),
      cache: cacheInfo(view),
    };
  });
}

export function registerReadTools(server: McpServer, deps: Deps): void {
  registerSearch(server, deps);
  registerListByTag(server, deps);
  registerRecent(server, deps);
  registerTags(server, deps);
  registerDuplicates(server, deps);
  registerNetworkReadTools(server, deps);
}
