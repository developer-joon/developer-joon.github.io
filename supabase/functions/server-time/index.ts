// Reads the HTTP Date header of a fixed set of Korean ticketing sites so the
// browser tool at /tools/server-time/ can estimate their clocks. Browsers cannot
// read another origin's Date header (CORS), so this function does the request.
// Only hosts in SITES can be reached: the function never takes a URL from the
// caller and never forwards query strings, so it cannot act as an open proxy.

export type Site = { label: string; url: string };

export const SITES: Record<string, Site> = {
  "nol-ticket": {
    label: "NOL 티켓 (구 인터파크 티켓)",
    url: "https://nol.interpark.com/ticket",
  },
  "melon-ticket": {
    label: "멜론티켓",
    url: "https://ticket.melon.com/main/index.htm",
  },
  "yes24-ticket": { label: "YES24 티켓", url: "https://ticket.yes24.com/" },
  "ticketlink": { label: "티켓링크", url: "https://www.ticketlink.co.kr/" },
  "korail": { label: "코레일", url: "https://www.korail.com/" },
  "srt": { label: "SRT", url: "https://etk.srail.kr/main.do" },
  "timeticket": { label: "타임티켓", url: "https://timeticket.co.kr/" },
  "naver-booking": { label: "네이버 예약", url: "https://booking.naver.com/" },
  "weverse-shop": { label: "위버스샵", url: "https://shop.weverse.io/" },
  "megabox": { label: "메가박스", url: "https://www.megabox.co.kr/" },
  "lottecinema": { label: "롯데시네마", url: "https://www.lottecinema.co.kr/" },
};

const ALLOWED_ORIGINS = new Set([
  "https://www.breadlab.ai",
  "https://breadlab.ai",
  "http://localhost:4000",
]);
const UPSTREAM_TIMEOUT_MS = 5000;
const USER_AGENT =
  "breadlab-server-time/1.0 (+https://www.breadlab.ai/tools/server-time/)";

export type ServerTimeDependencies = {
  fetch(url: string, init: RequestInit): Promise<Response>;
  now(): number;
};

const defaultDependencies: ServerTimeDependencies = {
  fetch: (url, init) => fetch(url, init),
  now: () => Date.now(),
};

function respond(
  status: number,
  body: unknown,
  origin: string | null,
): Response {
  const headers = new Headers({
    "cache-control": "no-store",
    "content-type": "application/json; charset=utf-8",
    "vary": "Origin",
    "x-content-type-options": "nosniff",
  });
  if (origin) {
    headers.set("access-control-allow-origin", origin);
    headers.set("access-control-allow-methods", "GET, OPTIONS");
    headers.set("access-control-max-age", "86400");
  }
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers,
  });
}

type Probe = {
  response: Response;
  method: "HEAD" | "GET";
  startedAt: number;
  endedAt: number;
};

async function probe(
  url: string,
  method: "HEAD" | "GET",
  deps: ServerTimeDependencies,
): Promise<Probe> {
  const startedAt = deps.now();
  const response = await deps.fetch(url, {
    method,
    redirect: "manual",
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    headers: { "user-agent": USER_AGENT, "cache-control": "no-cache" },
  });
  const endedAt = deps.now();
  // Only the headers matter; never download a body.
  response.body?.cancel().catch(() => undefined);
  return { response, method, startedAt, endedAt };
}

export async function handleServerTime(
  request: Request,
  deps: ServerTimeDependencies = defaultDependencies,
): Promise<Response> {
  const requestOrigin = request.headers.get("origin");
  if (requestOrigin !== null && !ALLOWED_ORIGINS.has(requestOrigin)) {
    return respond(403, { error: "origin_forbidden" }, null);
  }
  const origin = requestOrigin;

  if (request.method === "OPTIONS") return respond(204, null, origin);
  if (request.method !== "GET") {
    return respond(405, { error: "method_not_allowed" }, origin);
  }

  const params = new URL(request.url).searchParams;
  if (params.get("list") === "1") {
    return respond(200, {
      sites: Object.entries(SITES).map(([key, site]) => ({
        key,
        label: site.label,
      })),
    }, origin);
  }

  const key = params.get("site") ?? "";
  if (!Object.hasOwn(SITES, key)) {
    return respond(400, { error: "unknown_site" }, origin);
  }
  const site = SITES[key];

  let result: Probe;
  try {
    result = await probe(site.url, "HEAD", deps);
    const status = result.response.status;
    if (
      status === 405 || status === 501 || !result.response.headers.get("date")
    ) {
      result = await probe(site.url, "GET", deps);
    }
  } catch {
    return respond(502, { error: "upstream_unreachable" }, origin);
  }

  const serverDate = result.response.headers.get("date");
  const serverEpochMs = serverDate ? Date.parse(serverDate) : NaN;
  if (!serverDate || !Number.isFinite(serverEpochMs)) {
    return respond(502, { error: "upstream_no_date" }, origin);
  }
  // A cached CDN response keeps the Date of the original fetch, which can be
  // hours old. Such a header says nothing about the server clock right now.
  const age = Number(result.response.headers.get("age") ?? "0");
  if (age > 0) {
    return respond(502, { error: "upstream_cached" }, origin);
  }

  return respond(200, {
    site: key,
    label: site.label,
    method: result.method,
    serverDate,
    serverEpochMs,
    fetchStartedAt: result.startedAt,
    fetchEndedAt: result.endedAt,
    functionNow: deps.now(),
  }, origin);
}

if (typeof Deno !== "undefined" && import.meta.main) {
  Deno.serve((request) => handleServerTime(request));
}
