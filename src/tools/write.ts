import type { McpServer, ToolAnnotations } from "@modelcontextprotocol/server";
import * as z from "zod";
import type { CacheView } from "../cache/postsCache.js";
import { fetchPageMeta } from "../net/pageMeta.js";
import { type GateResult, gateAndApply } from "../writes/apply.js";
import {
  type Plan,
  planAdd,
  planDelete,
  planMergeTags,
  planRenameTag,
  planRetag,
  planSetRead,
} from "../writes/plan.js";
import { defineTool, ToolInputError } from "./define.js";
import type { Deps } from "./deps.js";

const BULK_NOTE =
  "A change touching more than one bookmark is not applied on the first call: it returns a preview and a confirm token. Call again with the same arguments plus confirm to apply it.";

const write = (extra: Partial<ToolAnnotations>): ToolAnnotations => ({
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: true,
  ...extra,
});

const urls = z.array(z.string().min(1)).min(1).max(50);
const tags = z.array(z.string()).max(100);
const confirm = z.string().optional().describe("Token from a preview, to apply that exact change");

/** Rewriting whole bookmarks from a cache that may miss newer remote edits could undo them. */
function assertFresh(view: CacheView, plan: Plan): void {
  if (!view.stale || !plan.change.ops.some((op) => op.kind === "add")) return;
  throw new ToolInputError(
    `Your bookmarks changed on Pinboard since the last download and Pinboard allows a new download in ${view.retryAfterSeconds ?? 300} seconds. Try again then, so this change does not undo those edits.`,
  );
}

function present(result: GateResult, plan: Plan): unknown {
  if (result.kind === "rejected") throw new ToolInputError(result.reason);
  if (result.kind === "preview") {
    const { kind: _kind, ...rest } = result;
    return { status: "preview", ...rest, next: "Call again with the same arguments plus confirm to apply." };
  }
  const outcome = result.result;
  const nothing = plan.change.ops.length === 0;
  if (nothing && outcome.refused.length > 0 && outcome.notFound.length === 0) {
    throw new ToolInputError(outcome.refused.map((r) => `${r.url}: ${r.reason}`).join("\n"));
  }
  const status = outcome.failed ? "partial" : nothing ? "nothing to do" : "applied";
  return { status, ...outcome };
}

async function runPlan(deps: Deps, build: (view: CacheView) => Plan, token: string | undefined): Promise<unknown> {
  const view = await deps.cache.get();
  const plan = build(view);
  assertFresh(view, plan);
  return present(await gateAndApply(plan, token, deps), plan);
}

function registerAdd(server: McpServer, deps: Deps): void {
  const input = z.object({
    url: z.string().min(1),
    title: z.string().optional().describe("Defaults to the page title, else the URL"),
    description: z.string().optional(),
    tags: tags.optional(),
    unread: z.boolean().optional(),
    shared: z.boolean().optional(),
    replace: z.boolean().default(false).describe("Overwrite an existing bookmark for this URL"),
    confirm,
  });
  const spec = {
    name: "pinboard_add",
    title: "Add a bookmark",
    description: "Add one bookmark. Refuses a URL that is already bookmarked unless replace is true.",
    input,
    annotations: write({}),
  };
  defineTool(server, deps, spec, async (args) => {
    const title = args.title ?? (await fetchPageMeta(args.url, deps)).meta.title ?? args.url;
    return runPlan(deps, (view) => planAdd(view.posts, { ...args, title }), args.confirm);
  });
}

function registerRetag(server: McpServer, deps: Deps): void {
  const input = z.object({
    urls,
    set: tags.optional().describe("Replace all tags with these"),
    add: tags.optional(),
    remove: tags.optional(),
    confirm,
  });
  const spec = {
    name: "pinboard_retag",
    title: "Change tags",
    description: `Change the tags on bookmarks (exact URLs). Use set, or add and/or remove. Keeps each bookmark's date, notes and privacy. ${BULK_NOTE}`,
    input,
    annotations: write({ idempotentHint: true }),
  };
  defineTool(server, deps, spec, async ({ confirm: token, ...args }) =>
    runPlan(deps, (view) => planRetag(view.posts, args), token),
  );
}

function registerSetRead(server: McpServer, deps: Deps): void {
  const input = z.object({ urls, read: z.boolean(), confirm });
  const spec = {
    name: "pinboard_set_read",
    title: "Mark read or unread",
    description: `Mark bookmarks (exact URLs) as read or unread. ${BULK_NOTE}`,
    input,
    annotations: write({ idempotentHint: true }),
  };
  defineTool(server, deps, spec, async ({ confirm: token, ...args }) =>
    runPlan(deps, (view) => planSetRead(view.posts, args), token),
  );
}

function registerRenameTag(server: McpServer, deps: Deps): void {
  const input = z.object({ from: z.string().min(1), to: z.string().min(1), confirm });
  const spec = {
    name: "pinboard_rename_tag",
    title: "Rename a tag",
    description: `Rename a tag on every bookmark (folds into the new tag if it exists). ${BULK_NOTE}`,
    input,
    annotations: write({ destructiveHint: true }),
  };
  defineTool(server, deps, spec, async ({ confirm: token, ...args }) =>
    runPlan(deps, (view) => planRenameTag(view.posts, args), token),
  );
}

function registerMergeTags(server: McpServer, deps: Deps): void {
  const input = z.object({ from: z.array(z.string().min(1)).min(1).max(20), into: z.string().min(1), confirm });
  const spec = {
    name: "pinboard_merge_tags",
    title: "Merge tags",
    description: `Merge several tags into one. ${BULK_NOTE}`,
    input,
    annotations: write({ destructiveHint: true }),
  };
  defineTool(server, deps, spec, async ({ confirm: token, ...args }) =>
    runPlan(deps, (view) => planMergeTags(view.posts, args), token),
  );
}

function registerDelete(server: McpServer, deps: Deps): void {
  const input = z.object({ urls, confirm });
  const spec = {
    name: "pinboard_delete",
    title: "Delete bookmarks",
    description: `Delete bookmarks by exact URL only. A URL that only nearly matches a bookmark is refused. ${BULK_NOTE}`,
    input,
    annotations: write({ destructiveHint: true }),
  };
  defineTool(server, deps, spec, async ({ confirm: token, ...args }) =>
    runPlan(deps, (view) => planDelete(view.posts, args), token),
  );
}

export function registerWriteTools(server: McpServer, deps: Deps): void {
  registerAdd(server, deps);
  registerRetag(server, deps);
  registerSetRead(server, deps);
  registerRenameTag(server, deps);
  registerMergeTags(server, deps);
  registerDelete(server, deps);
}
