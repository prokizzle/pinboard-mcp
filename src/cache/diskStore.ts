import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Bookmark } from "../pinboard/types.js";

export const CACHE_VERSION = 1;

export interface CacheFile {
  version: typeof CACHE_VERSION;
  updateTime: string;
  fetchedAt: string;
  posts: Bookmark[];
}

export function cacheFileName(username: string): string {
  const digest = createHash("sha256").update(username).digest("hex");
  return `posts-${digest.slice(0, 12)}.json`;
}

function isBookmark(value: unknown): value is Bookmark {
  if (value === null || typeof value !== "object") return false;
  const b = value as Record<string, unknown>;
  return (
    typeof b.url === "string" &&
    typeof b.title === "string" &&
    typeof b.description === "string" &&
    Array.isArray(b.tags) &&
    b.tags.every((t) => typeof t === "string") &&
    typeof b.time === "string" &&
    typeof b.unread === "boolean" &&
    typeof b.shared === "boolean"
  );
}

function isCacheFile(value: unknown): value is CacheFile {
  if (value === null || typeof value !== "object") return false;
  const f = value as Record<string, unknown>;
  return (
    f.version === CACHE_VERSION &&
    typeof f.updateTime === "string" &&
    typeof f.fetchedAt === "string" &&
    Number.isFinite(Date.parse(f.fetchedAt)) &&
    Array.isArray(f.posts) &&
    f.posts.every(isBookmark)
  );
}

/** Reads the cache file; a missing, corrupt or wrong-version file reads as null. */
export async function readCacheFile(dir: string, username: string): Promise<CacheFile | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(join(dir, cacheFileName(username)), "utf8"));
    return isCacheFile(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Writes the cache file atomically: a 0600 temp file renamed over the target, in a 0700 directory. */
export async function writeCacheFile(dir: string, username: string, data: CacheFile): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const target = join(dir, cacheFileName(username));
  const temp = `${target}.tmp`;
  await writeFile(temp, JSON.stringify(data), { mode: 0o600 });
  await rename(temp, target);
}
