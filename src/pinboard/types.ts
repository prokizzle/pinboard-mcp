/** A post as Pinboard's JSON API returns it. */
export interface RawPost {
  href: string;
  description?: string;
  extended?: string;
  meta?: string;
  hash?: string;
  time?: string;
  shared?: string;
  toread?: string;
  tags?: string;
}

export interface Bookmark {
  url: string;
  title: string;
  description: string;
  tags: string[];
  time: string;
  unread: boolean;
  shared: boolean;
}

export function splitTags(tags: string | undefined): string[] {
  return (tags ?? "").split(/\s+/).filter((tag) => tag.length > 0);
}

function yesNo(value: boolean): string {
  return value ? "yes" : "no";
}

export function parseBookmark(raw: RawPost): Bookmark {
  return {
    url: raw.href,
    title: raw.description ?? "",
    description: raw.extended ?? "",
    tags: splitTags(raw.tags),
    time: raw.time ?? "",
    unread: raw.toread === "yes",
    shared: raw.shared !== "no",
  };
}

/**
 * Parameters for posts/add that rewrite a bookmark without losing anything.
 * Pinboard has no update call, so date (`dt`), privacy and notes must be resent.
 */
export function toAddParams(b: Bookmark, replace: boolean): Record<string, string> {
  return {
    url: b.url,
    description: b.title,
    extended: b.description,
    tags: b.tags.join(" "),
    dt: b.time,
    shared: yesNo(b.shared),
    toread: yesNo(b.unread),
    replace: yesNo(replace),
  };
}

/** Rebuilds a bookmark from posts/add parameters (used to patch the local cache). */
export function fromAddParams(params: Record<string, string>, fallbackTime: string): Bookmark {
  return {
    url: params.url ?? "",
    title: params.description ?? "",
    description: params.extended ?? "",
    tags: splitTags(params.tags),
    time: params.dt || fallbackTime,
    unread: params.toread === "yes",
    shared: params.shared !== "no",
  };
}
