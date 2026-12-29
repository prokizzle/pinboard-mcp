import { join } from "node:path";

export interface Config {
  token: string;
  username: string;
  allowWrites: boolean;
  cacheDir: string | null;
}

export class ConfigError extends Error {
  override name = "ConfigError";
}

const TOKEN_PATTERN = /^[^:\s]+:[A-Za-z0-9]+$/;
const REDACTED = "[redacted]";

function resolveCacheDir(env: Record<string, string | undefined>, home: string): string | null {
  const explicit = env.PINBOARD_CACHE_DIR;
  if (explicit === "off") return null;
  if (explicit) return explicit;
  const base = env.XDG_CACHE_HOME || join(home, ".cache");
  return join(base, "pinboard-mcp");
}

export function loadConfig(env: Record<string, string | undefined>, home: string): Config {
  const token = env.PINBOARD_TOKEN;
  if (!token) {
    throw new ConfigError("PINBOARD_TOKEN is not set. Use username:TOKEN from pinboard.in/settings/password.");
  }
  if (!TOKEN_PATTERN.test(token)) {
    throw new ConfigError("PINBOARD_TOKEN must look like username:TOKEN (from pinboard.in/settings/password).");
  }
  const username = token.slice(0, token.indexOf(":"));
  return {
    token,
    username,
    allowWrites: env.PINBOARD_ALLOW_WRITES === "1",
    cacheDir: resolveCacheDir(env, home),
  };
}

function replaceAll(text: string, needle: string): string {
  return needle ? text.split(needle).join(REDACTED) : text;
}

export function redact(text: string, token?: string): string {
  const withoutQuery = text.replace(/auth_token=[^&\s"']*/gi, `auth_token=${REDACTED}`);
  if (!token) return withoutQuery;
  return [token, encodeURIComponent(token)].reduce(replaceAll, withoutQuery);
}
