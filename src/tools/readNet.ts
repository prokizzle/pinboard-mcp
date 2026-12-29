import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import { suggestTags } from "../core/tagSuggest.js";
import { checkLinks } from "../net/linkCheck.js";
import { fetchPageMeta } from "../net/pageMeta.js";
import { cacheInfo, defineTool, READ_ANNOTATIONS, ToolInputError } from "./define.js";
import type { Deps } from "./deps.js";

async function currentTags(deps: Deps, url: string): Promise<string[]> {
  try {
    const view = await deps.cache.get();
    return view.posts.find((p) => p.url === url)?.tags ?? [];
  } catch {
    return [];
  }
}

function registerCheckLinks(server: McpServer, deps: Deps): void {
  const input = z.object({
    urls: z.array(z.string()).min(1).max(100).optional().describe("URLs to check"),
    tag: z.string().min(1).optional().describe("Check bookmarks with this tag"),
    unread: z.literal(true).optional().describe("Check unread bookmarks"),
    limit: z.number().int().min(1).max(100).default(25),
  });
  const spec = {
    name: "pinboard_check_links",
    title: "Check links",
    description:
      "Check whether bookmarked pages still load. Give exactly one of urls, tag or unread: true. Status is ok, dead (404/410 or unknown host), error or blocked (private or local address). Fetches the pages themselves.",
    input,
    annotations: READ_ANNOTATIONS,
  };
  defineTool(server, deps, spec, async ({ urls, tag, unread, limit }) => {
    const sources = [urls, tag, unread].filter((s) => s !== undefined).length;
    if (sources !== 1) throw new ToolInputError("Give exactly one of urls, tag or unread: true.");
    if (urls) return { results: await checkLinks(urls.slice(0, limit), deps) };
    const view = await deps.cache.get();
    const wanted = tag?.toLowerCase();
    const targets = view.posts
      .filter((p) => (wanted ? p.tags.some((t) => t.toLowerCase() === wanted) : p.unread))
      .sort((a, b) => b.time.localeCompare(a.time))
      .slice(0, limit)
      .map((p) => p.url);
    return { results: await checkLinks(targets, deps), cache: cacheInfo(view) };
  });
}

function registerSuggestTags(server: McpServer, deps: Deps): void {
  const input = z.object({
    url: z.string().min(1),
    title: z.string().optional(),
    description: z.string().optional(),
    max: z.number().int().min(1).max(10).default(5),
  });
  const spec = {
    name: "pinboard_suggest_tags",
    title: "Suggest tags",
    description:
      "Suggest tags for a URL from the tags you already use, based on the page title, description and URL. Never invents new tags. Fetches the page (failures are not fatal).",
    input,
    annotations: READ_ANNOTATIONS,
  };
  defineTool(server, deps, spec, async (args) => {
    const [page, existingTags, current] = await Promise.all([
      fetchPageMeta(args.url, deps),
      deps.client.tags(),
      currentTags(deps, args.url),
    ]);
    const title = page.meta.title ?? args.title;
    const description = page.meta.description ?? args.description;
    const suggestions = suggestTags({
      url: args.url,
      title,
      description,
      existingTags,
      currentTags: current,
      max: args.max,
    });
    return { suggestions, meta: { ...page.meta, ...(page.error ? { error: page.error } : {}) } };
  });
}

export function registerNetworkReadTools(server: McpServer, deps: Deps): void {
  registerCheckLinks(server, deps);
  registerSuggestTags(server, deps);
}
