import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { beforeAll, describe, expect, test } from "vitest";
import { VERSION } from "../src/version.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const entry = `${root}dist/index.js`;
const baseEnv = { PATH: process.env.PATH ?? "", HOME: root, PINBOARD_CACHE_DIR: "off" };

beforeAll(() => {
  execFileSync(`${root}node_modules/.bin/tsc`, ["-p", "tsconfig.build.json"], { cwd: root, stdio: "pipe" });
}, 60000);

function run(env: Record<string, string>) {
  return spawnSync(process.execPath, [entry], { env: { ...baseEnv, ...env }, input: "", encoding: "utf8" });
}

describe("bin", () => {
  test("package.json version matches VERSION", () => {
    const pkg = JSON.parse(readFileSync(`${root}package.json`, "utf8")) as { version: string };
    expect(pkg.version).toBe(VERSION);
  });

  test("exits 1 without a token", () => {
    const result = run({});
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("PINBOARD_TOKEN is not set");
    expect(result.stdout).toBe("");
  });

  test("does not echo a malformed token", () => {
    const result = run({ PINBOARD_TOKEN: "alice:bad token" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("PINBOARD_TOKEN must look like");
    expect(result.stderr).not.toContain("bad token");
  });

  test("serves the read tools over stdio", async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [entry],
      env: { ...baseEnv, PINBOARD_TOKEN: "alice:0123456789ABCDEF" },
      stderr: "pipe",
    });
    let stderr = "";
    transport.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const client = new Client({ name: "bin-test", version: "1.0.0" });
    await client.connect(transport);
    const { tools } = await client.listTools();
    await client.close();
    expect(tools).toHaveLength(7);
    expect(stderr).toContain("pinboard-mcp ready");
    expect(stderr).not.toContain("0123456789ABCDEF");
  });
});
