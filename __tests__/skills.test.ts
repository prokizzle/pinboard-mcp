import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { makeDeps } from "./helpers/deps.js";
import { connect } from "./helpers/mcpClient.js";
import { loadSkill, parseSkill, skillDirs, skillText, toolNamesIn } from "./helpers/skills.js";

const EXPECTED_SKILLS = ["pinboard-research", "pinboard-tag-cleanup", "pinboard-triage"];
const README = readFileSync(join(import.meta.dirname, "..", "README.md"), "utf8");

let readTools: string[] = [];
let allTools: string[] = [];

async function toolNames(allowWrites: boolean): Promise<string[]> {
  const { client, close } = await connect(makeDeps({ allowWrites }).deps);
  try {
    return (await client.listTools()).tools.map((t) => t.name);
  } finally {
    await close();
  }
}

beforeAll(async () => {
  readTools = await toolNames(false);
  allTools = await toolNames(true);
});
afterAll(() => {
  readTools = [];
  allTools = [];
});

describe("parseSkill", () => {
  test("rejects a file without frontmatter", () => {
    expect(() => parseSkill("x", "# no frontmatter\n")).toThrow(/no frontmatter/);
  });

  test("rejects frontmatter that is not valid YAML", () => {
    expect(() => parseSkill("x", "---\nname: x\ndescription: a: b\n---\nbody\n")).toThrow();
  });

  test("finds tool names", () => {
    expect(toolNamesIn("Call `pinboard_search`, then pinboard_tags and pinboard_search.")).toEqual([
      "pinboard_search",
      "pinboard_tags",
    ]);
  });
});

describe("skills", () => {
  test("the skills directory holds exactly the expected skills", () => {
    expect(skillDirs()).toEqual(EXPECTED_SKILLS);
  });

  describe.each(EXPECTED_SKILLS)("%s", (dir) => {
    test("frontmatter has a matching name and a triggering description", () => {
      const { frontmatter } = loadSkill(dir);
      expect(Object.keys(frontmatter).sort()).toEqual(["description", "name"]);
      expect(frontmatter.name).toBe(dir);
      const description = String(frontmatter.description);
      expect(description).toMatch(/^Use when /);
      expect(description).toMatch(/Pinboard/);
      expect(description.length).toBeLessThanOrEqual(1024);
    });

    test("every tool it names exists in the server, and it names at least one", () => {
      const names = toolNamesIn(skillText(dir));
      expect(names.length).toBeGreaterThan(0);
      for (const name of names) expect(allTools, `${dir} names ${name}`).toContain(name);
    });

    test("it says what happens when the server or the write tools are missing", () => {
      const text = skillText(dir);
      expect(text).toMatch(/not installed/);
      const writes = toolNamesIn(text).filter((name) => !readTools.includes(name));
      if (writes.length === 0) return;
      expect(text).toMatch(/PINBOARD_ALLOW_WRITES=1/);
      expect(text).toMatch(/approv/i);
    });

    test("the README lists it", () => {
      expect(README).toContain(`\`${dir}\``);
    });
  });

  test("the README shows the install command", () => {
    expect(README).toContain("npx skills add prokizzle/pinboard-mcp");
  });
});
