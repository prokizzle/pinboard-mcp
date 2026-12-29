import { expect, test } from "vitest";
import { USER_AGENT, VERSION } from "../src/version.js";

test("user agent names the package and version", () => {
  expect(VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  expect(USER_AGENT).toBe(`pinboard-mcp/${VERSION} (+https://github.com/prokizzle/pinboard-mcp)`);
});
