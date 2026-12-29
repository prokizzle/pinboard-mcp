import type { CallToolResult } from "@modelcontextprotocol/server";
import { redact } from "../config.js";

export function ok(data: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

export function fail(message: string, token?: string): CallToolResult {
  return { content: [{ type: "text", text: redact(message, token) }], isError: true };
}
