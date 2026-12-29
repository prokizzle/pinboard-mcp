import { describe, expect, test } from "vitest";
import { ConfigError, loadConfig, redact } from "../src/config.js";

const TOKEN = "alice:0123456789ABCDEF";

describe("loadConfig", () => {
  test("reads the token and defaults", () => {
    const config = loadConfig({ PINBOARD_TOKEN: TOKEN }, "/home/a");
    expect(config).toEqual({
      token: TOKEN,
      username: "alice",
      allowWrites: false,
      cacheDir: "/home/a/.cache/pinboard-mcp",
    });
  });

  test("honors XDG_CACHE_HOME and PINBOARD_CACHE_DIR", () => {
    expect(loadConfig({ PINBOARD_TOKEN: TOKEN, XDG_CACHE_HOME: "/x" }, "/h").cacheDir).toBe("/x/pinboard-mcp");
    expect(loadConfig({ PINBOARD_TOKEN: TOKEN, PINBOARD_CACHE_DIR: "off" }, "/h").cacheDir).toBeNull();
    expect(loadConfig({ PINBOARD_TOKEN: TOKEN, PINBOARD_CACHE_DIR: "/c" }, "/h").cacheDir).toBe("/c");
  });

  test("enables writes only for exactly 1", () => {
    expect(loadConfig({ PINBOARD_TOKEN: TOKEN, PINBOARD_ALLOW_WRITES: "1" }, "/h").allowWrites).toBe(true);
    for (const value of ["true", "yes", "0", " 1"]) {
      expect(loadConfig({ PINBOARD_TOKEN: TOKEN, PINBOARD_ALLOW_WRITES: value }, "/h").allowWrites).toBe(false);
    }
  });

  test("fails when the token is missing", () => {
    expect(() => loadConfig({}, "/h")).toThrow(ConfigError);
    expect(() => loadConfig({}, "/h")).toThrow(/PINBOARD_TOKEN is not set/);
    expect(() => loadConfig({ PINBOARD_TOKEN: "" }, "/h")).toThrow(/PINBOARD_TOKEN is not set/);
  });

  test("fails on a malformed token without echoing it", () => {
    for (const bad of ["alice", "alice:abc def"]) {
      let message = "";
      try {
        loadConfig({ PINBOARD_TOKEN: bad }, "/h");
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(/PINBOARD_TOKEN must look like username:TOKEN/);
      expect(message).not.toContain(bad);
    }
  });
});

describe("redact", () => {
  test("hides auth_token query values", () => {
    const out = redact("GET https://api.pinboard.in/v1/posts/all?auth_token=alice%3A0123&format=json");
    expect(out).toContain("auth_token=[redacted]&format=json");
    expect(out).not.toContain("0123");
  });

  test("hides the literal token", () => {
    expect(redact(`boom ${TOKEN}`, TOKEN)).toBe("boom [redacted]");
  });

  test("hides the url-encoded token", () => {
    expect(redact("x alice%3A0123456789ABCDEF y", TOKEN)).toBe("x [redacted] y");
  });
});
