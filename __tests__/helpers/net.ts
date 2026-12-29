import type { LookupFn } from "../../src/net/safeFetch.js";

/** A lookup that resolves hosts from a table; unknown hosts fail like DNS ENOTFOUND. */
export function fakeLookup(table: Record<string, string[]>): LookupFn & { hosts: string[] } {
  const hosts: string[] = [];
  const fn = async (host: string) => {
    hosts.push(host);
    const addresses = table[host];
    if (!addresses) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND" });
    return addresses.map((address) => ({ address, family: (address.includes(":") ? 6 : 4) as 4 | 6 }));
  };
  return Object.assign(fn, { hosts });
}

/** A stream that yields `chunkSize` bytes per pull until `total` bytes, recording whether it was cancelled. */
export function countingStream(total: number, chunkSize = 64 * 1024, prefix = "") {
  const state = { cancelled: false, sent: 0 };
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.sent >= total) {
        controller.close();
        return;
      }
      const head = state.sent === 0 ? encoder.encode(prefix) : new Uint8Array(0);
      const size = Math.min(chunkSize, total - state.sent);
      const chunk = new Uint8Array(size).fill(32);
      chunk.set(head.subarray(0, size));
      state.sent += size;
      controller.enqueue(chunk);
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { stream, state };
}
