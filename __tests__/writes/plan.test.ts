import { describe, expect, test } from "vitest";
import {
  planAdd,
  planDelete,
  planMergeTags,
  planRenameTag,
  planRetag,
  planSetRead,
  validateTag,
} from "../../src/writes/plan.js";
import { fixturePosts } from "../helpers/posts.js";

const posts = fixturePosts();
const GUIDE = "https://www.example.com/ruby-guide/?utm_source=feed";
const GUIDE2 = "https://example.com/ruby-guide";
const NEWS = "https://news.example.com/unread-story";
const PRIVATE = "https://private.example.org/notes";

describe("validateTag", () => {
  test("accepts normal tags and rejects bad ones", () => {
    expect(validateTag("ruby")).toBeNull();
    expect(validateTag(".private")).toBeNull();
    expect(validateTag("")).toMatch(/empty/);
    expect(validateTag("a b")).toMatch(/whitespace/);
    expect(validateTag("a,b")).toMatch(/comma/);
    expect(validateTag("x".repeat(256))).toMatch(/255/);
  });
});

describe("planRetag", () => {
  test("add and remove keep other tags, dedupe and preserve date, privacy and notes", () => {
    const plan = planRetag(posts, { urls: [PRIVATE], add: ["work", "notes", "work"], remove: ["NOTES"] });
    expect(plan.change.tool).toBe("pinboard_retag");
    expect(plan.affected).toBe(1);
    const op = plan.change.ops[0];
    expect(op?.kind).toBe("add");
    if (op?.kind !== "add") throw new Error("expected add op");
    expect(op.params.tags).toBe(".private work notes");
    expect(op.params.dt).toBe("2026-07-01T09:00:00Z");
    expect(op.params.shared).toBe("no");
    expect(op.params.extended).toBe("Only for me.");
    expect(op.params.replace).toBe("yes");
    expect(plan.preview[0]).toEqual({
      url: PRIVATE,
      before: { tags: ["notes", ".private"] },
      after: { tags: [".private", "work", "notes"] },
    });
  });

  test("set replaces the tag list", () => {
    const plan = planRetag(posts, { urls: [GUIDE], set: ["ruby", "guides"] });
    const op = plan.change.ops[0];
    if (op?.kind !== "add") throw new Error("expected add op");
    expect(op.params.tags).toBe("ruby guides");
  });

  test("bookmarks whose tags do not change produce no op", () => {
    const plan = planRetag(posts, { urls: [GUIDE2, NEWS], add: ["ruby"] });
    expect(plan.affected).toBe(1);
    expect(plan.change.ops).toHaveLength(1);
  });

  test("set together with add is refused", () => {
    expect(() => planRetag(posts, { urls: [GUIDE], set: ["a"], add: ["b"] })).toThrow(/either set or add\/remove/);
  });

  test("nothing to do is refused", () => {
    expect(() => planRetag(posts, { urls: [GUIDE] })).toThrow(/set, add or remove/);
  });

  test("unknown URLs are reported, not guessed", () => {
    const plan = planRetag(posts, { urls: ["https://nope.test/"], add: ["x"] });
    expect(plan.notFound).toEqual(["https://nope.test/"]);
    expect(plan.change.ops).toEqual([]);
  });

  test("invalid tags throw", () => {
    expect(() => planRetag(posts, { urls: [GUIDE], add: ["a b"] })).toThrow(/whitespace/);
  });
});

describe("planSetRead", () => {
  test("only changes bookmarks whose state differs", () => {
    const plan = planSetRead(posts, { urls: [NEWS, GUIDE2], read: true });
    expect(plan.affected).toBe(1);
    const op = plan.change.ops[0];
    if (op?.kind !== "add") throw new Error("expected add op");
    expect(op.params.url).toBe(NEWS);
    expect(op.params.toread).toBe("no");
    expect(op.params.dt).toBe("2026-05-01T09:00:00Z");
    expect(plan.preview[0]).toEqual({ url: NEWS, before: { unread: true }, after: { unread: false } });
  });
});

describe("planDelete", () => {
  test("exact URL gives one delete op", () => {
    const plan = planDelete(posts, { urls: [` ${GUIDE2} `] });
    expect(plan.change.ops).toEqual([{ kind: "delete", url: GUIDE2 }]);
    expect(plan.affected).toBe(1);
  });

  test("a near match is refused and named", () => {
    const only = posts.filter((p) => p.url === GUIDE2);
    const plan = planDelete(only, { urls: ["https://www.example.com/ruby-guide/"] });
    expect(plan.change.ops).toEqual([]);
    expect(plan.refused).toHaveLength(1);
    expect(plan.refused[0]?.reason).toContain(GUIDE2);
  });

  test("no match at all is not found", () => {
    const plan = planDelete(posts, { urls: ["https://nope.test/"] });
    expect(plan.notFound).toEqual(["https://nope.test/"]);
  });
});

describe("planRenameTag", () => {
  test("counts affected bookmarks case-insensitively", () => {
    const plan = planRenameTag(posts, { from: "RUBY", to: "ruby-lang" });
    expect(plan.affected).toBe(2);
    expect(plan.change).toEqual({
      tool: "pinboard_rename_tag",
      ops: [{ kind: "rename", from: "RUBY", to: "ruby-lang" }],
    });
    expect(plan.preview).toHaveLength(2);
  });

  test("renaming to the same tag throws", () => {
    expect(() => planRenameTag(posts, { from: "ruby", to: "ruby" })).toThrow(/same/);
  });

  test("a tag nobody uses is not found", () => {
    const plan = planRenameTag(posts, { from: "missing", to: "other" });
    expect(plan.change.ops).toEqual([]);
    expect(plan.notFound).toEqual(["missing"]);
  });
});

describe("planMergeTags", () => {
  test("one rename per source tag, affected counts unique bookmarks", () => {
    const plan = planMergeTags(posts, { from: ["ruby", "programming", "unused"], into: "code" });
    expect(plan.change.ops).toEqual([
      { kind: "rename", from: "ruby", to: "code" },
      { kind: "rename", from: "programming", to: "code" },
    ]);
    expect(plan.affected).toBe(2);
    expect(plan.notFound).toEqual(["unused"]);
  });
});

describe("planAdd", () => {
  test("refuses an existing URL without replace", () => {
    const plan = planAdd(posts, { url: GUIDE2, title: "x", replace: false });
    expect(plan.change.ops).toEqual([]);
    expect(plan.refused[0]?.reason).toMatch(/already bookmarked/);
  });

  test("builds posts/add params and truncates the title", () => {
    const plan = planAdd(posts, {
      url: "https://new.test/a",
      title: "t".repeat(300),
      description: "notes",
      tags: ["one", "two"],
      unread: true,
      replace: false,
    });
    const op = plan.change.ops[0];
    if (op?.kind !== "add") throw new Error("expected add op");
    expect(op.params.description).toHaveLength(255);
    expect(op.params).toMatchObject({
      url: "https://new.test/a",
      extended: "notes",
      tags: "one two",
      toread: "yes",
      replace: "no",
    });
    expect(op.params.shared).toBeUndefined();
    expect(plan.affected).toBe(1);
  });

  test("replacing an existing bookmark keeps its date and privacy unless given", () => {
    const plan = planAdd(posts, { url: PRIVATE, title: "New title", replace: true });
    const op = plan.change.ops[0];
    if (op?.kind !== "add") throw new Error("expected add op");
    expect(op.params).toMatchObject({ dt: "2026-07-01T09:00:00Z", shared: "no", replace: "yes" });
  });

  test("rejects an invalid URL and invalid tags", () => {
    expect(() => planAdd(posts, { url: "nope", title: "x", replace: false })).toThrow(/valid URL/);
    expect(() => planAdd(posts, { url: "https://a.test/", title: "x", tags: ["a b"], replace: false })).toThrow(
      /whitespace/,
    );
  });
});
