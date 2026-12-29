import { McpServer } from "@modelcontextprotocol/server";
import type { Deps } from "./tools/deps.js";
import { registerReadTools } from "./tools/read.js";
import { registerWriteTools } from "./tools/write.js";
import { VERSION } from "./version.js";

export type { Deps } from "./tools/deps.js";

export function createServer(deps: Deps): McpServer {
  const server = new McpServer({ name: "pinboard-mcp", version: VERSION });
  registerReadTools(server, deps);
  if (deps.config.allowWrites) registerWriteTools(server, deps);
  return server;
}
