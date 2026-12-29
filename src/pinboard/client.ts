import { PinboardError, type PinboardHttp } from "./http.js";
import { type Bookmark, parseBookmark, type RawPost } from "./types.js";

function isRawPost(value: unknown): value is RawPost {
  return value !== null && typeof value === "object" && typeof (value as RawPost).href === "string";
}

function parseTagCounts(body: unknown): Record<string, number> {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return {};
  const entries = Object.entries(body as Record<string, unknown>)
    .map(([tag, count]) => [tag, Number(count)] as const)
    .filter(([, count]) => Number.isFinite(count));
  return Object.fromEntries(entries);
}

export class PinboardClient {
  private readonly http: PinboardHttp;

  constructor(http: PinboardHttp) {
    this.http = http;
  }

  async updateTime(): Promise<string> {
    const body = await this.http.get<{ update_time?: unknown }>("posts/update");
    if (typeof body?.update_time !== "string")
      throw new PinboardError("Pinboard sent an unexpected posts/update reply.");
    return body.update_time;
  }

  async allPosts(): Promise<Bookmark[]> {
    const body = await this.http.get<unknown>("posts/all");
    if (!Array.isArray(body)) throw new PinboardError("Pinboard sent an unexpected posts/all reply.");
    return body.filter(isRawPost).map(parseBookmark);
  }

  async tags(): Promise<Record<string, number>> {
    return parseTagCounts(await this.http.get<unknown>("tags/get"));
  }

  async add(params: Record<string, string>): Promise<void> {
    await this.http.get("posts/add", params);
  }

  async delete(url: string): Promise<void> {
    await this.http.get("posts/delete", { url });
  }

  async renameTag(from: string, to: string): Promise<void> {
    await this.http.get("tags/rename", { old: from, new: to });
  }
}
