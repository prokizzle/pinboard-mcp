import { redact } from "../config.js";
import { USER_AGENT } from "../version.js";
import { POSTS_ALL, type RateLimiter } from "./rateLimiter.js";

export type FetchFn = typeof fetch;

export const DEFAULT_BASE_URL = "https://api.pinboard.in/v1/";
const TIMEOUT_MS = 30000;
const POSTS_ALL_TIMEOUT_MS = 120000;
const BASE_BACKOFF_MS = 6000;
const MAX_RETRIES = 4;
const RETRY_KEY = "retry";
const RATE_LIMIT_MESSAGE = "Pinboard is rate limiting this account; try again in a few minutes.";
const AUTH_MESSAGE = "Pinboard rejected the token. Check PINBOARD_TOKEN.";
/** Methods whose body is a map of tag names, so a "result" key is a tag, not a status. */
const TAG_MAP_METHODS: ReadonlySet<string> = new Set(["tags/get"]);

export class PinboardError extends Error {
  override name = "PinboardError";
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

export interface PinboardHttpOptions {
  token: string;
  fetch: FetchFn;
  limiter: RateLimiter;
  sleep: (ms: number) => Promise<void>;
  baseUrl?: string;
}

function retryDelayMs(response: Response, attempt: number): number {
  const header = response.headers.get("retry-after");
  const seconds = header === null ? Number.NaN : Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  return BASE_BACKOFF_MS * 2 ** attempt;
}

function resultError(method: string, body: unknown): string | null {
  if (TAG_MAP_METHODS.has(method)) return null;
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  const record = body as Record<string, unknown>;
  for (const key of ["result_code", "result"]) {
    const value = record[key];
    if (typeof value === "string" && value !== "done") return value;
  }
  return null;
}

export class PinboardHttp {
  private readonly opts: PinboardHttpOptions;

  constructor(opts: PinboardHttpOptions) {
    this.opts = opts;
  }

  private buildUrl(method: string, params: Record<string, string>): URL {
    const url = new URL(method, this.opts.baseUrl ?? DEFAULT_BASE_URL);
    url.searchParams.set("auth_token", this.opts.token);
    url.searchParams.set("format", "json");
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return url;
  }

  private async send(method: string, url: URL): Promise<Response> {
    const timeout = method === POSTS_ALL ? POSTS_ALL_TIMEOUT_MS : TIMEOUT_MS;
    try {
      return await this.opts.fetch(url, {
        headers: { "user-agent": USER_AGENT, accept: "application/json" },
        signal: AbortSignal.timeout(timeout),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new PinboardError(redact(`Could not reach Pinboard: ${message}`, this.opts.token));
    }
  }

  private async fetchWithRetry(method: string, url: URL): Promise<Response> {
    for (let attempt = 0; ; attempt += 1) {
      // Retries use their own limiter key so a posts/all retry is not held for the five-minute window.
      const key = attempt === 0 ? method : RETRY_KEY;
      const response = await this.opts.limiter.schedule(key, () => this.send(method, url));
      if (response.status !== 429 && response.status !== 503) return response;
      if (attempt >= MAX_RETRIES) throw new PinboardError(RATE_LIMIT_MESSAGE, response.status);
      await this.opts.sleep(retryDelayMs(response, attempt));
    }
  }

  async get<T>(method: string, params: Record<string, string> = {}): Promise<T> {
    const response = await this.fetchWithRetry(method, this.buildUrl(method, params));
    if (response.status === 401 || response.status === 403) throw new PinboardError(AUTH_MESSAGE, response.status);
    if (!response.ok) throw new PinboardError(`Pinboard returned HTTP ${response.status}.`, response.status);
    const text = await response.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new PinboardError(`Pinboard response to ${method} was not valid JSON.`);
    }
    const error = resultError(method, body);
    if (error !== null) throw new PinboardError(error);
    return body as T;
  }
}
