import { type Bookmark, parseBookmark, type RawPost } from "../../src/pinboard/types.js";
import { fixtureJson } from "./fixtures.js";

export function fixturePosts(): Bookmark[] {
  return fixtureJson<RawPost[]>("posts-all.json").map(parseBookmark);
}

export function bookmark(overrides: Partial<Bookmark> & { url: string }): Bookmark {
  return {
    title: "Untitled",
    description: "",
    tags: [],
    time: "2026-01-01T00:00:00Z",
    unread: false,
    shared: true,
    ...overrides,
  };
}
