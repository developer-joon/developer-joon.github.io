// Backend for /tools/server-time/. Browsers cannot read another origin's Date
// header (CORS), so this function requests the site and returns only the Date
// header plus its own timings — never a body or any other header.
//
// Routes (all CORS-limited to ALLOWED_ORIGINS):
//   GET  ?list=1             preset sites
//   GET  ?site=<preset key>  probe a preset site
//   GET  ?host=<hostname>    probe any public https host (see checkHost/checkDns)
//   GET  ?messages=<host>    latest shared messages for a host
//   POST ?messages=<host>    post a message {nickname, body}
//
// Arbitrary hosts are limited to https on the default port, path "/", no
// redirects followed, and must resolve only to public addresses. Probes are
// rate limited per client IP hash and per target host in Postgres.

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
const DNS_TIMEOUT_MS = 3000;
const MAX_POST_BYTES = 2000;
const USER_AGENT =
  "breadlab-server-time/1.0 (+https://www.breadlab.ai/tools/server-time/)";
// Used only if SERVER_TIME_IP_SALT is unset. A public fallback salt still keeps
// raw IPs out of the database, but the hashes could be brute-forced over the
// IPv4 space, so set the secret in production.
const FALLBACK_IP_SALT = "breadlab-server-time-fallback-salt";

const BLOCKED_SUFFIXES = [
  "localhost",
  "local",
  "internal",
  "arpa",
  "home.arpa",
  // Never let the function call Supabase (including itself).
  "supabase.co",
  "supabase.in",
  "supabase.net",
];

export type DnsRecordType = "A" | "AAAA";

export type ServerTimeDependencies = {
  fetch(url: string, init: RequestInit): Promise<Response>;
  now(): number;
  env(name: string): string | undefined;
  // null when the runtime has no DNS API.
  resolveDns:
    | ((host: string, type: DnsRecordType, signal: AbortSignal) => Promise<string[]>)
    | null;
  rpc(name: string, args: Record<string, unknown>): Promise<unknown>;
};

type RpcClient = {
  rpc(
    name: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: unknown }>;
};
let serviceClient: RpcClient | null = null;

const defaultDependencies: ServerTimeDependencies = {
  fetch: (url, init) => fetch(url, init),
  now: () => Date.now(),
  env: (name) => Deno.env.get(name),
  resolveDns: typeof Deno !== "undefined" && typeof Deno.resolveDns === "function"
    ? (host, type, signal) => Deno.resolveDns(host, type, { signal })
    : null,
  rpc: async (name, args) => {
    if (!serviceClient) {
      const url = Deno.env.get("SUPABASE_URL");
      const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
      if (!url || !key) throw new Error("service_unconfigured");
      const { createClient } = await import("npm:@supabase/supabase-js@2.117.0");
      serviceClient = createClient(url, key, {
        auth: { persistSession: false, autoRefreshToken: false },
      }) as unknown as RpcClient;
    }
    const { data, error } = await serviceClient.rpc(name, args);
    if (error) throw new Error("rpc_failed");
    return data;
  },
};

// ---------- responses ----------

function respond(
  status: number,
  body: unknown,
  origin: string | null,
  retryAfter?: number,
): Response {
  const headers = new Headers({
    "cache-control": "no-store",
    "content-type": "application/json; charset=utf-8",
    "vary": "Origin",
    "x-content-type-options": "nosniff",
  });
  if (origin) {
    headers.set("access-control-allow-origin", origin);
    headers.set("access-control-allow-methods", "GET, POST, OPTIONS");
    headers.set("access-control-allow-headers", "content-type");
    headers.set("access-control-expose-headers", "retry-after");
    headers.set("access-control-max-age", "86400");
  }
  if (retryAfter) headers.set("retry-after", String(retryAfter));
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers,
  });
}

// ---------- host and address checks ----------

// Returns a lowercase hostname, or null for anything that is not a plain public
// DNS name: IP literals in any notation, single labels, ports, userinfo, paths,
// and internal suffixes. Callers send a bare hostname; ':' '@' '/' never pass.
export function checkHost(input: string): string | null {
  const host = input.trim().toLowerCase().replace(/\.$/, "");
  if (host.length < 3 || host.length > 253) return null;
  if (!/^[a-z0-9.-]+$/.test(host)) return null;
  const labels = host.split(".");
  if (labels.length < 2) return null;
  if (
    labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  ) return null;
  // A real TLD is letters (or punycode). This rejects 127.0.0.1, 2130706433,
  // 0x7f.1, 0177.0.0.1 and friends, which URL parsers treat as IPv4.
  if (!/^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(labels[labels.length - 1])) {
    return null;
  }
  try {
    if (new URL(`https://${host}/`).hostname !== host) return null;
  } catch {
    return null;
  }
  if (BLOCKED_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`))) {
    return null;
  }
  return host;
}

function parseIpv4(text: string): number | null {
  const parts = text.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part) || Number(part) > 255) return null;
    value = value * 256 + Number(part);
  }
  return value;
}

const BLOCKED_V4: [string, number][] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16], // link-local, incl. cloud metadata 169.254.169.254
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

function isBlockedIpv4(value: number): boolean {
  return BLOCKED_V4.some(([base, bits]) => {
    const size = 2 ** (32 - bits);
    const start = parseIpv4(base)!;
    return value >= start && value < start + size;
  });
}

function parseIpv6(text: string): number[] | null {
  let s = text.split("%")[0].toLowerCase();
  let tail: number[] = [];
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (v4) {
    const n = parseIpv4(v4[1]);
    if (n === null) return null;
    tail = [Math.floor(n / 65536), n % 65536];
    s = s.slice(0, -v4[1].length);
    if (s.endsWith(":") && !s.endsWith("::")) s = s.slice(0, -1);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const groups = (h: string) =>
    h === ""
      ? []
      : h.split(":").map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  const head = groups(halves[0]);
  const rest = halves.length === 2 ? groups(halves[1]) : [];
  if ([...head, ...rest].some(Number.isNaN)) return null;
  const total = head.length + rest.length + tail.length;
  if (halves.length === 1) return total === 8 ? [...head, ...tail] : null;
  if (total > 7) return null;
  return [...head, ...new Array(8 - total).fill(0), ...rest, ...tail];
}

function isBlockedIpv6(g: number[]): boolean {
  const embeddedV4 = (hi: number, lo: number) => isBlockedIpv4(hi * 65536 + lo);
  if (g.slice(0, 6).every((x) => x === 0)) return true; // ::, ::1, IPv4-compatible
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return embeddedV4(g[6], g[7]); // IPv4-mapped
  }
  if (g[0] === 0x64 && g[1] === 0xff9b) {
    return g[2] !== 0 || embeddedV4(g[6], g[7]); // NAT64 (local-use /48 blocked)
  }
  if (g[0] === 0x2002) return embeddedV4(g[1], g[2]); // 6to4
  if (g[0] === 0x2001 && g[1] === 0) return true; // Teredo
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentation
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true; // discard
  if ((g[0] & 0xfe00) === 0xfc00) return true; // ULA fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80) return true; // link-local
  if ((g[0] & 0xffc0) === 0xfec0) return true; // site-local (deprecated)
  if ((g[0] & 0xff00) === 0xff00) return true; // multicast
  return false;
}

export function isPublicAddress(address: string): boolean {
  const v4 = parseIpv4(address);
  if (v4 !== null) return !isBlockedIpv4(v4);
  const v6 = parseIpv6(address);
  if (v6 !== null) return !isBlockedIpv6(v6);
  return false;
}

// Every A/AAAA answer must be public. Limitation: fetch() resolves the name
// again, so a host with a very short TTL could answer differently the second
// time (DNS rebinding). Only the Date header is ever returned, never a body or
// other headers, and redirects are not followed, which limits what such a
// request can reveal.
async function checkDns(
  host: string,
  deps: ServerTimeDependencies,
): Promise<"ok" | "blocked" | "not_found" | "unavailable"> {
  if (!deps.resolveDns) return "unavailable"; // fail closed
  const signal = AbortSignal.timeout(DNS_TIMEOUT_MS);
  const results = await Promise.allSettled([
    deps.resolveDns(host, "A", signal),
    deps.resolveDns(host, "AAAA", signal),
  ]);
  const addresses: string[] = [];
  let hardError = false;
  for (const result of results) {
    if (result.status === "fulfilled") addresses.push(...result.value);
    // A missing record type surfaces as NotFound; anything else is an error.
    else if ((result.reason as Error)?.name !== "NotFound") hardError = true;
  }
  if (addresses.length === 0) return hardError ? "unavailable" : "not_found";
  return addresses.every(isPublicAddress) ? "ok" : "blocked";
}

// ---------- client identity ----------

function clientIp(request: Request): string {
  const cf = request.headers.get("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

async function ipHash(request: Request, deps: ServerTimeDependencies): Promise<string> {
  const salt = deps.env("SERVER_TIME_IP_SALT") || FALLBACK_IP_SALT;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${salt}:${clientIp(request)}`),
  );
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// ---------- messages ----------

const PROFANITY = [
  "시발", "씨발", "씨빨", "ㅅㅂ", "ㅆㅂ", "병신", "ㅄ", "ㅂㅅ", "개새끼", "좆",
  "지랄", "니애미", "느금마", "fuck", "shit", "bitch", "asshole", "cunt",
];
const LINK_PATTERN =
  /https?:|www\.|[a-z0-9-]+\.(?:[a-z0-9-]+\.)*[a-z]{2,}|[a-z0-9-]+\s*(?:\[\.\]|\(\.\)|\(dot\)|\[dot\])\s*[a-z]{2,}/i;

function cleanText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/\s+/g, " ").trim();
}

export function checkMessage(
  input: { nickname?: unknown; body?: unknown },
): { nickname: string; body: string } | { error: string } {
  const nickname = cleanText(input.nickname) || "익명";
  const body = cleanText(input.body);
  if (!body) return { error: "empty_message" };
  if ([...nickname].length > 12) return { error: "nickname_too_long" };
  if ([...body].length > 100) return { error: "message_too_long" };
  for (const text of [nickname, body]) {
    if (LINK_PATTERN.test(text)) return { error: "link_not_allowed" };
    const squashed = text.toLowerCase().replace(/[\s\p{P}\p{S}\d]/gu, "");
    if (PROFANITY.some((word) => squashed.includes(word))) {
      return { error: "profanity" };
    }
  }
  return { nickname, body };
}

async function handleMessages(
  request: Request,
  host: string,
  origin: string | null,
  deps: ServerTimeDependencies,
): Promise<Response> {
  try {
    if (request.method === "GET") {
      const rows = await deps.rpc("server_time_list_messages", { p_host: host });
      return respond(200, { host, messages: Array.isArray(rows) ? rows : [] }, origin);
    }
    const raw = await request.text();
    if (raw.length > MAX_POST_BYTES) {
      return respond(413, { error: "payload_too_large" }, origin);
    }
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(raw);
    } catch {
      return respond(400, { error: "invalid_json" }, origin);
    }
    const message = checkMessage(payload ?? {});
    if ("error" in message) return respond(400, message, origin);
    const result = await deps.rpc("server_time_post_message", {
      p_ip_hash: await ipHash(request, deps),
      p_host: host,
      p_nickname: message.nickname,
      p_body: message.body,
    }) as Record<string, unknown> | null;
    if (result?.error === "rate_limited") {
      const retry = Number(result.retry_after) || 60;
      return respond(429, { error: "rate_limited", retry_after: retry }, origin, retry);
    }
    if (result?.error === "duplicate") return respond(409, { error: "duplicate" }, origin);
    return respond(201, { message: result }, origin);
  } catch {
    return respond(503, { error: "storage_unavailable" }, origin);
  }
}

// ---------- probing ----------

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
  // Only the Date header matters; never download a body.
  response.body?.cancel().catch(() => undefined);
  return { response, method, startedAt, endedAt };
}

const DNS_ERRORS = {
  blocked: [400, "host_not_allowed"],
  not_found: [400, "host_not_found"],
  unavailable: [503, "dns_unavailable"],
} as const;

async function handleProbe(
  request: Request,
  params: URLSearchParams,
  origin: string | null,
  receivedAt: number,
  deps: ServerTimeDependencies,
): Promise<Response> {
  let site: string | null = null;
  let label: string;
  let host: string;
  let url: string;
  if (params.has("site")) {
    const key = params.get("site") ?? "";
    if (!Object.hasOwn(SITES, key)) {
      return respond(400, { error: "unknown_site" }, origin);
    }
    site = key;
    label = SITES[key].label;
    url = SITES[key].url;
    host = new URL(url).hostname;
  } else {
    const checked = checkHost(params.get("host") ?? "");
    if (!checked) return respond(400, { error: "host_not_allowed" }, origin);
    host = label = checked;
    url = `https://${checked}/`;
  }

  try {
    const retry = Number(
      await deps.rpc("server_time_consume_probe", {
        p_ip_hash: await ipHash(request, deps),
        p_host: host,
      }),
    );
    if (retry > 0) {
      return respond(429, { error: "rate_limited", retry_after: retry }, origin, retry);
    }
  } catch {
    return respond(503, { error: "rate_limit_unavailable" }, origin);
  }

  if (!site) {
    const dns = await checkDns(host, deps);
    if (dns !== "ok") {
      const [status, error] = DNS_ERRORS[dns];
      return respond(status, { error }, origin);
    }
  }

  let result: Probe;
  try {
    result = await probe(url, "HEAD", deps);
    const status = result.response.status;
    if (
      status === 405 || status === 501 || !result.response.headers.get("date")
    ) {
      result = await probe(url, "GET", deps);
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
    site,
    host,
    label,
    method: result.method,
    serverDate,
    serverEpochMs,
    // receivedAt..fetchStartedAt is the function's own work before the upstream
    // request (rate limit, DNS); the browser subtracts it from the round trip.
    receivedAt,
    fetchStartedAt: result.startedAt,
    fetchEndedAt: result.endedAt,
    functionNow: deps.now(),
  }, origin);
}

// ---------- entry ----------

export async function handleServerTime(
  request: Request,
  deps: ServerTimeDependencies = defaultDependencies,
): Promise<Response> {
  const receivedAt = deps.now();
  const requestOrigin = request.headers.get("origin");
  if (requestOrigin !== null && !ALLOWED_ORIGINS.has(requestOrigin)) {
    return respond(403, { error: "origin_forbidden" }, null);
  }
  const origin = requestOrigin;

  if (request.method === "OPTIONS") return respond(204, null, origin);
  if (request.method !== "GET" && request.method !== "POST") {
    return respond(405, { error: "method_not_allowed" }, origin);
  }

  const params = new URL(request.url).searchParams;
  if (params.has("messages")) {
    const host = checkHost(params.get("messages") ?? "");
    if (!host) return respond(400, { error: "host_not_allowed" }, origin);
    return handleMessages(request, host, origin, deps);
  }
  if (request.method !== "GET") {
    return respond(405, { error: "method_not_allowed" }, origin);
  }
  if (params.get("list") === "1") {
    return respond(200, {
      sites: Object.entries(SITES).map(([key, site]) => ({
        key,
        label: site.label,
        host: new URL(site.url).hostname,
      })),
    }, origin);
  }
  if (params.has("site") || params.has("host")) {
    return handleProbe(request, params, origin, receivedAt, deps);
  }
  return respond(400, { error: "unknown_request" }, origin);
}

if (typeof Deno !== "undefined" && import.meta.main) {
  Deno.serve((request) => handleServerTime(request));
}
