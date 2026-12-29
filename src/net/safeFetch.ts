import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { FetchFn } from "../pinboard/http.js";
import { USER_AGENT } from "../version.js";
import { isBlockedAddress } from "./ipRanges.js";

export { isBlockedAddress } from "./ipRanges.js";

export type LookupFn = (host: string) => Promise<Array<{ address: string; family: 4 | 6 }>>;

export class BlockedUrlError extends Error {
  override name = "BlockedUrlError";
}

export interface SafeFetchOptions {
  fetch: FetchFn;
  lookup: LookupFn;
  method?: "GET" | "HEAD";
  maxBytes: number;
  timeoutMs?: number;
  maxRedirects?: number;
  /** Return false to skip reading the body (for example, non-HTML content). */
  shouldReadBody?: (status: number, headers: Headers) => boolean;
}

export interface SafeResponse {
  status: number;
  finalUrl: string;
  headers: Headers;
  body: Uint8Array;
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

export const defaultLookup: LookupFn = async (host) => {
  const results = await dnsLookup(host, { all: true });
  return results.map((r) => ({ address: r.address, family: r.family === 6 ? 6 : 4 }));
};

async function assertAllowed(url: URL, lookup: LookupFn): Promise<void> {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new BlockedUrlError(`blocked: only http and https URLs are fetched (got ${url.protocol})`);
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost")) {
    throw new BlockedUrlError(`blocked: ${host} is a local address`);
  }
  if (isIP(host)) {
    if (isBlockedAddress(host)) throw new BlockedUrlError(`blocked: ${host} is a private or local address`);
    return;
  }
  const addresses = await lookup(host);
  if (addresses.length === 0 || addresses.some((a) => isBlockedAddress(a.address))) {
    throw new BlockedUrlError(`blocked: ${host} resolves to a private or local address`);
  }
}

async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  if (total >= maxBytes) await reader.cancel().catch(() => undefined);
  const out = new Uint8Array(Math.min(total, maxBytes));
  let offset = 0;
  for (const chunk of chunks) {
    const part = chunk.subarray(0, out.byteLength - offset);
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

async function discard(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

/**
 * Fetches a URL from the public internet only: http(s) schemes, every hop's host
 * checked against private ranges, manual redirects, one overall timeout, capped body.
 */
export async function safeFetch(url: string, opts: SafeFetchOptions): Promise<SafeResponse> {
  const signal = AbortSignal.timeout(opts.timeoutMs ?? 10000);
  const maxRedirects = opts.maxRedirects ?? 5;
  let current = new URL(url);
  for (let hops = 0; ; hops += 1) {
    await assertAllowed(current, opts.lookup);
    const response = await opts.fetch(current, {
      method: opts.method ?? "GET",
      redirect: "manual",
      signal,
      headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5" },
    });
    const location = response.headers.get("location");
    if (REDIRECTS.has(response.status) && location) {
      await discard(response);
      if (hops >= maxRedirects) throw new Error(`too many redirects (more than ${maxRedirects})`);
      current = new URL(location, current);
      continue;
    }
    const wanted = opts.method !== "HEAD" && (opts.shouldReadBody?.(response.status, response.headers) ?? true);
    const body = wanted ? await readCapped(response, opts.maxBytes) : new Uint8Array(0);
    if (!wanted) await discard(response);
    return { status: response.status, finalUrl: current.href, headers: response.headers, body };
  }
}
