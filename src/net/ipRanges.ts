import { isIP } from "node:net";

type Cidr = readonly [base: number, prefix: number];

function v4(a: number, b: number, c: number, d: number): number {
  return ((a << 24) >>> 0) + (b << 16) + (c << 8) + d;
}

/** IPv4 ranges a page fetch must never reach. */
const BLOCKED_V4: readonly Cidr[] = [
  [v4(0, 0, 0, 0), 8], // unspecified / "this network"
  [v4(10, 0, 0, 0), 8], // private
  [v4(100, 64, 0, 0), 10], // CGNAT
  [v4(127, 0, 0, 0), 8], // loopback
  [v4(169, 254, 0, 0), 16], // link-local (cloud metadata)
  [v4(172, 16, 0, 0), 12], // private
  [v4(192, 0, 0, 0), 24], // IETF protocol assignments
  [v4(192, 168, 0, 0), 16], // private
  [v4(198, 18, 0, 0), 15], // benchmarking
  [v4(224, 0, 0, 0), 4], // multicast
  [v4(240, 0, 0, 0), 4], // reserved and broadcast
];

function parseV4(address: string): number | null {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return null;
  const [a = 0, b = 0, c = 0, d = 0] = parts;
  return v4(a, b, c, d);
}

function inCidr(value: number, [base, prefix]: Cidr): boolean {
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (value & mask) >>> 0 === (base & mask) >>> 0;
}

function isBlockedV4(value: number): boolean {
  return BLOCKED_V4.some((cidr) => inCidr(value, cidr));
}

function expandV6(address: string): number[] | null {
  let text = address.split("%")[0] ?? "";
  const tail = text.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (tail?.[1]) {
    const value = parseV4(tail[1]);
    if (value === null) return null;
    text = `${text.slice(0, -tail[1].length)}${(value >>> 16).toString(16)}:${(value & 0xffff).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...rest];
  const values = groups.map((g) => Number.parseInt(g, 16));
  return values.some((v) => !Number.isInteger(v) || v < 0 || v > 0xffff) ? null : values;
}

function embeddedV4(groups: number[]): number {
  return (((groups[6] ?? 0) << 16) >>> 0) + (groups[7] ?? 0);
}

function isBlockedV6(groups: number[]): boolean {
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0] = groups;
  const firstFiveZero = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0;
  if (firstFiveZero && g5 === 0xffff) return isBlockedV4(embeddedV4(groups)); // IPv4-mapped
  if (firstFiveZero && g5 === 0) return true; // unspecified, loopback, IPv4-compatible
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return isBlockedV4(embeddedV4(groups)); // NAT64
  }
  if ((g0 & 0xffc0) === 0xfe80) return true; // link-local
  if ((g0 & 0xfe00) === 0xfc00) return true; // unique-local
  return (g0 & 0xff00) === 0xff00; // multicast
}

/** True when an address is loopback, private, link-local, unique-local, CGNAT, unspecified, multicast or invalid. */
export function isBlockedAddress(address: string): boolean {
  const bare = address.replace(/^\[|\]$/g, "");
  const kind = isIP(bare.split("%")[0] ?? "");
  if (kind === 4) {
    const value = parseV4(bare);
    return value === null || isBlockedV4(value);
  }
  if (kind === 6) {
    const groups = expandV6(bare);
    return groups === null || isBlockedV6(groups);
  }
  return true;
}
