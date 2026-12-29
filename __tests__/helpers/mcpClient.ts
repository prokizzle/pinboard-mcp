import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { createServer, type Deps } from "../../src/server.js";

/** Connects an MCP client to the server in-process (no network, no ports). */
export async function connect(deps: Deps) {
  const handler = createMcpHandler(() => createServer(deps));
  const client = new Client({ name: "test-client", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
    fetch: (url, init) => handler.fetch(new Request(url, init)),
  });
  await client.connect(transport);
  return {
    client,
    close: async () => {
      await client.close();
      await handler.close();
    },
  };
}

interface TextResult {
  isError?: boolean;
  content?: Array<{ type: string; text?: string }>;
}

export function resultText(result: unknown): string {
  const first = (result as TextResult).content?.[0];
  return first?.type === "text" ? (first.text ?? "") : "";
}

export function resultJson<T = Record<string, unknown>>(result: unknown): T {
  return JSON.parse(resultText(result)) as T;
}

export async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  return client.callTool({ name, arguments: args }) as Promise<TextResult>;
}
