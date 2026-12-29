import { createHash } from "node:crypto";

export type Op =
  | { kind: "add"; params: Record<string, string> }
  | { kind: "delete"; url: string }
  | { kind: "rename"; from: string; to: string };

export interface Change {
  tool: string;
  ops: Op[];
}

export type ConsumeResult = "ok" | "unknown" | "expired" | "mismatch";

export interface ConfirmStoreOptions {
  now: () => number;
  randomBytes: (n: number) => Buffer;
  ttlMs?: number;
  max?: number;
}

interface Entry {
  hash: string;
  expiresAt: number;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === "object") {
    const sorted = Object.keys(value as Record<string, unknown>)
      .sort()
      .map((key) => [key, canonical((value as Record<string, unknown>)[key])]);
    return Object.fromEntries(sorted);
  }
  return value;
}

/** sha256 hex of the change as JSON with object keys sorted at every level. */
export function changeHash(change: Change): string {
  return createHash("sha256")
    .update(JSON.stringify(canonical(change)))
    .digest("hex");
}

/** Single-use, expiring confirm tokens bound to the exact change they preview. */
export class ConfirmStore {
  private readonly opts: Required<ConfirmStoreOptions>;
  private readonly entries = new Map<string, Entry>();

  constructor(opts: ConfirmStoreOptions) {
    this.opts = { ttlMs: 600000, max: 50, ...opts };
  }

  issue(change: Change): { token: string; expiresAt: string } {
    const token = `cfm_${this.opts.randomBytes(16).toString("hex")}`;
    const expiresAt = this.opts.now() + this.opts.ttlMs;
    this.entries.set(token, { hash: changeHash(change), expiresAt });
    while (this.entries.size > this.opts.max) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    return { token, expiresAt: new Date(expiresAt).toISOString() };
  }

  consume(token: string, change: Change): ConsumeResult {
    const entry = this.entries.get(token);
    if (!entry) return "unknown";
    this.entries.delete(token);
    if (this.opts.now() > entry.expiresAt) return "expired";
    return entry.hash === changeHash(change) ? "ok" : "mismatch";
  }
}
