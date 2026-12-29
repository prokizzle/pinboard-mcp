import { describe, expect, test } from "vitest";
import { STOPWORDS } from "../../src/core/stopwords.js";
import { type SuggestInput, suggestTags } from "../../src/core/tagSuggest.js";
import { fixtureJson } from "../helpers/fixtures.js";

interface Vector {
  name: string;
  input: SuggestInput;
  expected: string[];
}

const vectors = fixtureJson<Vector[]>("tag-suggest-vectors.json");

describe("suggestTags shared vectors", () => {
  for (const v of vectors) {
    test(v.name, () => {
      expect(suggestTags(v.input).map((s) => s.tag)).toEqual(v.expected);
    });
  }
});

describe("suggestTags details", () => {
  test("returns score and count", () => {
    const result = suggestTags({
      url: "https://ruby.example.org/",
      title: "Ruby",
      description: "ruby",
      existingTags: { ruby: 4 },
      currentTags: [],
      max: 5,
    });
    expect(result).toEqual([{ tag: "ruby", score: 6, count: 4 }]);
  });

  test("has a reasonable stopword list", () => {
    expect(STOPWORDS.size).toBeGreaterThanOrEqual(80);
    for (const word of ["the", "and", "of", "how", "your"]) expect(STOPWORDS.has(word)).toBe(true);
  });

  test("survives a URL that does not parse", () => {
    expect(suggestTags({ url: "::", title: "ruby", existingTags: { ruby: 1 }, currentTags: [], max: 5 })).toEqual([
      { tag: "ruby", score: 3, count: 1 },
    ]);
  });
});
