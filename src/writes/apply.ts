import type { PostsCache } from "../cache/postsCache.js";
import type { PinboardClient } from "../pinboard/client.js";
import { type Bookmark, fromAddParams } from "../pinboard/types.js";
import type { ConfirmStore, ConsumeResult, Op } from "./confirm.js";
import type { Plan } from "./planCommon.js";
import { renamedTags } from "./tagPlan.js";

export interface ApplyResult {
  applied: number;
  failed?: { op: Op; error: string };
  remaining: number;
  notFound: string[];
  refused: Plan["refused"];
}

export type GateResult =
  | {
      kind: "preview";
      preview: Plan["preview"];
      affected: number;
      confirm: string;
      expiresAt: string;
      notFound: string[];
      refused: Plan["refused"];
    }
  | { kind: "apply"; result: ApplyResult }
  | { kind: "rejected"; reason: string };

export interface ApplyDeps {
  client: PinboardClient;
  cache: PostsCache;
  store: ConfirmStore;
  now?: () => number;
}

const FRESH_PREVIEW = "Call the tool again without confirm for a fresh preview.";

const REJECTIONS: Record<Exclude<ConsumeResult, "ok">, string> = {
  unknown: `The confirm token is unknown or already used. Nothing was written. ${FRESH_PREVIEW}`,
  expired: `The confirm token expired. Nothing was written. ${FRESH_PREVIEW}`,
  mismatch: `The confirm token no longer matches this change (the arguments or the bookmarks changed). Nothing was written. ${FRESH_PREVIEW}`,
};

function patchFor(op: Op, nowIso: string): (posts: Bookmark[]) => Bookmark[] {
  switch (op.kind) {
    case "add": {
      const bookmark = fromAddParams(op.params, nowIso);
      return (posts) =>
        posts.some((p) => p.url === bookmark.url)
          ? posts.map((p) => (p.url === bookmark.url ? bookmark : p))
          : [bookmark, ...posts];
    }
    case "delete":
      return (posts) => posts.filter((p) => p.url !== op.url);
    case "rename":
      return (posts) => posts.map((p) => ({ ...p, tags: renamedTags(p.tags, [op.from], op.to) }));
  }
}

async function runOp(op: Op, client: PinboardClient): Promise<void> {
  if (op.kind === "add") return client.add(op.params);
  if (op.kind === "delete") return client.delete(op.url);
  return client.renameTag(op.from, op.to);
}

async function applyPlan(plan: Plan, deps: ApplyDeps): Promise<ApplyResult> {
  const { ops } = plan.change;
  const base = { notFound: plan.notFound, refused: plan.refused };
  const now = deps.now ?? Date.now;
  for (const [index, op] of ops.entries()) {
    try {
      await runOp(op, deps.client);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ...base, applied: index, failed: { op, error: message }, remaining: ops.length - index - 1 };
    }
    deps.cache.applyLocal(patchFor(op, new Date(now()).toISOString()));
  }
  return { ...base, applied: ops.length, remaining: 0 };
}

/**
 * Applies single-bookmark changes at once. A bulk change first returns a preview and a
 * confirm token; it applies only when called again with that token and an identical plan.
 */
export async function gateAndApply(plan: Plan, confirm: string | undefined, deps: ApplyDeps): Promise<GateResult> {
  if (confirm !== undefined) {
    const outcome = deps.store.consume(confirm, plan.change);
    if (outcome !== "ok") return { kind: "rejected", reason: REJECTIONS[outcome] };
    return { kind: "apply", result: await applyPlan(plan, deps) };
  }
  if (plan.affected > 1) {
    const { token, expiresAt } = deps.store.issue(plan.change);
    return {
      kind: "preview",
      preview: plan.preview,
      affected: plan.affected,
      confirm: token,
      expiresAt,
      notFound: plan.notFound,
      refused: plan.refused,
    };
  }
  return { kind: "apply", result: await applyPlan(plan, deps) };
}
