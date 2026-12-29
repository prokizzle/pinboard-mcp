export type FetchFn = typeof fetch;

export interface Route {
  match: (url: URL, init?: RequestInit) => boolean;
  respond: (url: URL, init?: RequestInit) => Response | Promise<Response>;
}

export interface RecordedCall {
  url: URL;
  init?: RequestInit;
}

export type FakeFetch = FetchFn & { calls: URL[]; requests: RecordedCall[] };

function toUrl(input: string | URL | Request): URL {
  if (input instanceof URL) return input;
  if (typeof input === "string") return new URL(input);
  return new URL(input.url);
}

export function fakeFetch(routes: Route[]): FakeFetch {
  const calls: URL[] = [];
  const requests: RecordedCall[] = [];
  const fn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = toUrl(input);
    calls.push(url);
    requests.push({ url, init });
    const route = routes.find((r) => r.match(url, init));
    if (!route) throw new Error(`fakeFetch: no route for ${url.href}`);
    return route.respond(url, init);
  };
  return Object.assign(fn, { calls, requests }) as FakeFetch;
}

export function json(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    ...init,
    headers: { "content-type": "application/json", ...(init.headers as Record<string, string>) },
  });
}

/** Route matching a Pinboard API method such as "posts/all". */
export function pinboardRoute(method: string, respond: Route["respond"]): Route {
  return { match: (url) => url.hostname === "api.pinboard.in" && url.pathname === `/v1/${method}`, respond };
}

/** Respond with each response in turn, repeating the last one. */
export function sequence(...responses: Array<() => Response>): Route["respond"] {
  let index = 0;
  return () => {
    const make = responses[Math.min(index, responses.length - 1)];
    index += 1;
    if (!make) throw new Error("sequence: no responses");
    return make();
  };
}
