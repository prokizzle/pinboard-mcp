import type { FetchFn } from "../pinboard/http.js";
import { BlockedUrlError, type LookupFn, type SafeResponse, safeFetch } from "./safeFetch.js";

export interface LinkResult {
  url: string;
  status: "ok" | "dead" | "error" | "blocked";
  httpStatus?: number;
  finalUrl?: string;
  reason?: string;
}

export interface LinkCheckDeps {
  fetch: FetchFn;
  lookup: LookupFn;
  concurrency?: number;
}

const GET_MAX_BYTES = 65536;
const RETRY_WITH_GET = new Set([403, 405, 501]);
const DEAD = new Set([404, 410]);

function classify(url: string, response: SafeResponse): LinkResult {
  const base = { url, httpStatus: response.status, finalUrl: response.finalUrl };
  if (response.status >= 200 && response.status < 300) return { ...base, status: "ok" };
  if (DEAD.has(response.status)) return { ...base, status: "dead" };
  return { ...base, status: "error" };
}

function fromError(url: string, error: unknown): LinkResult {
  if (error instanceof BlockedUrlError) return { url, status: "blocked", reason: error.message };
  const code = (error as { code?: string } | null)?.code;
  const name = (error as { name?: string } | null)?.name;
  const message = error instanceof Error ? error.message : String(error);
  if (code === "ENOTFOUND") return { url, status: "dead", reason: `host not found (${code})` };
  if (name === "TimeoutError") return { url, status: "error", reason: "timed out" };
  return { url, status: "error", reason: message };
}

async function checkOne(url: string, deps: LinkCheckDeps): Promise<LinkResult> {
  try {
    const head = await safeFetch(url, { fetch: deps.fetch, lookup: deps.lookup, method: "HEAD", maxBytes: 0 });
    if (!RETRY_WITH_GET.has(head.status)) return classify(url, head);
    const get = await safeFetch(url, { fetch: deps.fetch, lookup: deps.lookup, maxBytes: GET_MAX_BYTES });
    return classify(url, get);
  } catch (error) {
    return fromError(url, error);
  }
}

/** Checks URLs with a small worker pool; results keep the input order. */
export async function checkLinks(urls: readonly string[], deps: LinkCheckDeps): Promise<LinkResult[]> {
  const results: LinkResult[] = new Array(urls.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < urls.length) {
      const index = next;
      next += 1;
      results[index] = await checkOne(urls[index] as string, deps);
    }
  };
  const size = Math.max(1, Math.min(deps.concurrency ?? 4, urls.length));
  await Promise.all(Array.from({ length: size }, worker));
  return results;
}
