import { Parser } from "htmlparser2";
import type { FetchFn } from "../pinboard/http.js";
import { type LookupFn, safeFetch } from "./safeFetch.js";

export interface PageMeta {
  title?: string;
  description?: string;
  siteName?: string;
}

export const PAGE_MAX_BYTES = 1024 * 1024;
const MAX_VALUE_LENGTH = 500;
const HTML_TYPES = ["text/html", "application/xhtml+xml"];

interface Collected {
  title: string;
  ogTitle?: string;
  ogDescription?: string;
  description?: string;
  siteName?: string;
}

function clean(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const collapsed = value.replace(/\s+/g, " ").trim();
  return collapsed ? collapsed.slice(0, MAX_VALUE_LENGTH) : undefined;
}

function recordMeta(found: Collected, attrs: Record<string, string>): Collected {
  const key = (attrs.property ?? attrs.name ?? "").toLowerCase();
  const content = attrs.content;
  if (content === undefined) return found;
  if (key === "og:title" && found.ogTitle === undefined) return { ...found, ogTitle: content };
  if (key === "og:description" && found.ogDescription === undefined) return { ...found, ogDescription: content };
  if (key === "og:site_name" && found.siteName === undefined) return { ...found, siteName: content };
  if (key === "description" && found.description === undefined) return { ...found, description: content };
  return found;
}

function toMeta(found: Collected): PageMeta {
  const entries = [
    ["title", clean(found.ogTitle) ?? clean(found.title)],
    ["description", clean(found.ogDescription) ?? clean(found.description)],
    ["siteName", clean(found.siteName)],
  ].filter(([, value]) => value !== undefined);
  return Object.fromEntries(entries) as PageMeta;
}

/** Reads `<title>` and OpenGraph/description `<meta>` tags from the document head. */
export function parsePageMeta(html: string): PageMeta {
  let found: Collected = { title: "" };
  let inTitle = false;
  let titleSeen = false;
  let done = false;
  const parser = new Parser(
    {
      onopentag(name, attrs) {
        if (done) return;
        if (name === "title" && !titleSeen) inTitle = true;
        if (name === "meta") found = recordMeta(found, attrs);
        if (name === "body") done = true;
      },
      ontext(text) {
        if (!done && inTitle) found = { ...found, title: found.title + text };
      },
      onclosetag(name) {
        if (name === "title" && inTitle) {
          inTitle = false;
          titleSeen = true;
        }
        if (name === "head") done = true;
      },
    },
    { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true },
  );
  parser.write(html);
  parser.end();
  return toMeta(found);
}

function isHtml(headers: Headers): boolean {
  const type = (headers.get("content-type") ?? "").toLowerCase();
  return HTML_TYPES.some((t) => type.startsWith(t));
}

function decode(body: Uint8Array, headers: Headers): string {
  const charset = /charset=([^;]+)/i.exec(headers.get("content-type") ?? "")?.[1]?.trim();
  try {
    return new TextDecoder(charset || "utf-8").decode(body);
  } catch {
    return new TextDecoder("utf-8").decode(body);
  }
}

/** Fetches a page's metadata. Never throws: failures come back as `error` with empty metadata. */
export async function fetchPageMeta(
  url: string,
  deps: { fetch: FetchFn; lookup: LookupFn },
): Promise<{ meta: PageMeta; error?: string }> {
  try {
    const response = await safeFetch(url, {
      fetch: deps.fetch,
      lookup: deps.lookup,
      maxBytes: PAGE_MAX_BYTES,
      shouldReadBody: (status, headers) => status >= 200 && status < 300 && isHtml(headers),
    });
    if (response.status < 200 || response.status >= 300) return { meta: {}, error: `HTTP ${response.status}` };
    if (!isHtml(response.headers)) return { meta: {} };
    return { meta: parsePageMeta(decode(response.body, response.headers)) };
  } catch (error) {
    return { meta: {}, error: error instanceof Error ? error.message : String(error) };
  }
}
