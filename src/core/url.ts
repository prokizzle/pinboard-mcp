const TRACKING_PARAMS = new Set(["fbclid", "gclid", "ref"]);
const DEFAULT_PORTS = new Set(["80", "443"]);

function isTracking(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.startsWith("utm_") || TRACKING_PARAMS.has(lower);
}

function sortedQuery(params: URLSearchParams): string {
  const kept = [...params.entries()]
    .filter(([name]) => !isTracking(name))
    .sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)));
  return kept.length === 0 ? "" : `?${new URLSearchParams(kept).toString()}`;
}

/**
 * A comparison key for a URL: no scheme, no `www.`, no default port, no fragment,
 * no tracking parameters, sorted query, and no trailing slash except at the root.
 */
export function normalizeUrl(url: string): string {
  const trimmed = url.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed.toLowerCase();
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const port = parsed.port && !DEFAULT_PORTS.has(parsed.port) ? `:${parsed.port}` : "";
  const path = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, "") || "/" : "/";
  return `${host}${port}${path}${sortedQuery(parsed.searchParams)}`;
}
