import type { Bookmark } from "../pinboard/types.js";

export interface SearchQuery {
  query?: string;
  tags?: string[];
  untagged?: boolean;
  unread?: boolean;
  from?: string;
  to?: string;
  limit: number;
  offset: number;
}

type Filter = (b: Bookmark) => boolean;

function newestFirst(posts: readonly Bookmark[]): Bookmark[] {
  return [...posts].sort((a, b) => b.time.localeCompare(a.time));
}

function hasTag(b: Bookmark, tag: string): boolean {
  const wanted = tag.toLowerCase();
  return b.tags.some((t) => t.toLowerCase() === wanted);
}

function haystack(b: Bookmark): string {
  return [b.title, b.description, b.url, ...b.tags].join("\n").toLowerCase();
}

function textFilter(query: string): Filter | null {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return null;
  return (b) => {
    const text = haystack(b);
    return terms.every((term) => text.includes(term));
  };
}

function utcDate(time: string): string {
  return time.slice(0, 10);
}

function buildFilters(q: SearchQuery): Filter[] {
  const filters: Array<Filter | null> = [
    q.query ? textFilter(q.query) : null,
    q.tags && q.tags.length > 0 ? (b) => (q.tags ?? []).every((t) => hasTag(b, t)) : null,
    q.untagged ? (b) => b.tags.length === 0 : null,
    q.unread === undefined ? null : (b) => b.unread === q.unread,
    q.from ? (b) => utcDate(b.time) >= (q.from ?? "") : null,
    q.to ? (b) => utcDate(b.time) <= (q.to ?? "") : null,
  ];
  return filters.filter((f): f is Filter => f !== null);
}

export function searchBookmarks(posts: readonly Bookmark[], q: SearchQuery): { total: number; results: Bookmark[] } {
  const filters = buildFilters(q);
  const matches = newestFirst(posts.filter((b) => filters.every((f) => f(b))));
  return { total: matches.length, results: matches.slice(q.offset, q.offset + q.limit) };
}

export function listByTag(posts: readonly Bookmark[], tag: string, limit: number): Bookmark[] {
  return newestFirst(posts.filter((b) => hasTag(b, tag))).slice(0, limit);
}

export function recent(posts: readonly Bookmark[], count: number, unread?: boolean): Bookmark[] {
  const filtered = unread === undefined ? posts : posts.filter((b) => b.unread === unread);
  return newestFirst(filtered).slice(0, count);
}
