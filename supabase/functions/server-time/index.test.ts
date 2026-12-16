import assert from "node:assert/strict";
import {
  checkHost,
  checkMessage,
  handleServerTime,
  isPublicAddress,
  type ServerTimeDependencies,
  SITES,
} from "./index.ts";

const DATE = "Wed, 16 Dec 2026 10:58:30 GMT";

type Call = { url: string; init: RequestInit };
type RpcCall = { name: string; args: Record<string, unknown> };

function upstream(status = 200, headers: Record<string, string> = {}) {
  return new Response(null, { status, headers: { date: DATE, ...headers } });
}

function notFound(): Error {
  const error = new Error("no records");
  error.name = "NotFound";
  return error;
}

function dependencies(
  calls: Call[] = [],
  responses: (() => Response)[] = [() => upstream()],
  options: {
    dns?: Record<string, string[]>;
    rpcCalls?: RpcCall[];
    rpc?: (name: string, args: Record<string, unknown>) => unknown;
  } = {},
): ServerTimeDependencies {
  let clock = 1_000;
  return {
    fetch: (url, init) => {
      calls.push({ url, init });
      const next = responses.shift();
      if (!next) throw new Error("unexpected fetch");
      return Promise.resolve(next());
    },
    now: () => (clock += 10),
    env: (name) => (name === "SERVER_TIME_IP_SALT" ? "test-salt" : undefined),
    resolveDns: (host, type) => {
      const records = options.dns?.[`${host}/${type}`];
      return records ? Promise.resolve(records) : Promise.reject(notFound());
    },
    rpc: (name, args) => {
      options.rpcCalls?.push({ name, args });
      return Promise.resolve(options.rpc ? options.rpc(name, args) : 0);
    },
  };
}

function request(
  query: string,
  method = "GET",
  origin?: string,
  body?: string,
  headers: Record<string, string> = {},
): Request {
  const h = new Headers(headers);
  if (origin) h.set("origin", origin);
  return new Request(
    `https://project.supabase.co/functions/v1/server-time${query}`,
    { method, headers: h, body },
  );
}

Deno.test("returns the upstream Date header with server-side timings", async () => {
  const calls: Call[] = [];
  const rpcCalls: RpcCall[] = [];
  const response = await handleServerTime(
    request("?site=ticketlink", "GET", "https://www.breadlab.ai"),
    dependencies(calls, undefined, { rpcCalls }),
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(
    response.headers.get("access-control-allow-origin"),
    "https://www.breadlab.ai",
  );
  assert.deepEqual(await response.json(), {
    site: "ticketlink",
    host: "www.ticketlink.co.kr",
    label: SITES.ticketlink.label,
    method: "HEAD",
    serverDate: DATE,
    serverEpochMs: Date.parse(DATE),
    receivedAt: 1_010,
    fetchStartedAt: 1_020,
    fetchEndedAt: 1_030,
    functionNow: 1_040,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, SITES.ticketlink.url);
  assert.equal(calls[0].init.method, "HEAD");
  assert.equal(calls[0].init.redirect, "manual");
  assert.equal(rpcCalls[0].name, "server_time_consume_probe");
  assert.equal(rpcCalls[0].args.p_host, "www.ticketlink.co.kr");
  assert.match(String(rpcCalls[0].args.p_ip_hash), /^[0-9a-f]{64}$/);
});

Deno.test("falls back to GET when HEAD is not allowed", async () => {
  const calls: Call[] = [];
  const response = await handleServerTime(
    request("?site=korail"),
    dependencies(calls, [() => upstream(405), () => upstream(200)]),
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.method, "GET");
  assert.deepEqual(calls.map((call) => call.init.method), ["HEAD", "GET"]);
});

Deno.test("probes any public host at https root after a DNS check", async () => {
  const calls: Call[] = [];
  const response = await handleServerTime(
    request("?host=Example.COM"),
    dependencies(calls, undefined, {
      dns: { "example.com/A": ["93.184.215.14"] },
    }),
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.site, null);
  assert.equal(body.host, "example.com");
  assert.deepEqual(calls.map((call) => call.url), ["https://example.com/"]);
});

Deno.test("refuses hosts that resolve to private addresses", async () => {
  for (const address of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "::1", "fd00:ec2::254"]) {
    const calls: Call[] = [];
    const type = address.includes(":") ? "AAAA" : "A";
    const response = await handleServerTime(
      request("?host=rebind.example.org"),
      dependencies(calls, undefined, {
        dns: {
          "rebind.example.org/A": ["93.184.215.14", ...(type === "A" ? [address] : [])],
          ...(type === "AAAA" ? { "rebind.example.org/AAAA": [address] } : {}),
        },
      }),
    );
    assert.equal(response.status, 400, address);
    assert.deepEqual(await response.json(), { error: "host_not_allowed" });
    assert.equal(calls.length, 0);
  }
});

Deno.test("fails closed when DNS is unavailable or the host does not exist", async () => {
  const deps = dependencies([], []);
  deps.resolveDns = null;
  const unavailable = await handleServerTime(request("?host=example.com"), deps);
  assert.equal(unavailable.status, 503);

  const missing = await handleServerTime(
    request("?host=nothing-here.example.com"),
    dependencies([], []),
  );
  assert.equal(missing.status, 400);
  assert.deepEqual(await missing.json(), { error: "host_not_found" });
});

Deno.test("rejects IP literals, internal names, ports, and userinfo", async () => {
  for (
    const host of [
      "127.0.0.1", "2130706433", "0x7f.0x1", "0177.0.0.1", "0x7f000001",
      "[::1]", "::1", "localhost", "foo.localhost", "printer.local",
      "db.internal", "intranet", "example.com:8443", "user@example.com",
      "example.com/path", "http://example.com", "1.1.1.1.nip.io.1",
      "project.supabase.co", "", "a..b.com", "-bad.com",
    ]
  ) {
    assert.equal(checkHost(host), null, host);
    const calls: Call[] = [];
    const rpcCalls: RpcCall[] = [];
    const response = await handleServerTime(
      request(`?host=${encodeURIComponent(host)}`),
      dependencies(calls, undefined, { rpcCalls }),
    );
    assert.equal(response.status, 400, host);
    assert.equal(calls.length + rpcCalls.length, 0, host);
  }
  assert.equal(checkHost("ticket.melon.com."), "ticket.melon.com");
  assert.equal(checkHost("xn--3e0b707e.xn--3e0b707e"), "xn--3e0b707e.xn--3e0b707e");
});

Deno.test("classifies public and private addresses", () => {
  for (
    const address of [
      "0.0.0.0", "10.0.0.1", "100.64.0.1", "127.0.0.1", "169.254.169.254",
      "172.16.0.1", "172.31.255.255", "192.168.1.1", "224.0.0.1", "255.255.255.255",
      "::", "::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::a00:1",
      "fc00::1", "fd12:3456::1", "fe80::1", "ff02::1", "2001:db8::1", "garbage",
    ]
  ) assert.equal(isPublicAddress(address), false, address);
  for (
    const address of [
      "1.1.1.1", "8.8.8.8", "172.32.0.1", "100.128.0.1", "2606:4700::6810:84e5",
      "::ffff:8.8.8.8",
    ]
  ) assert.equal(isPublicAddress(address), true, address);
});

Deno.test("returns 429 with retry-after when the probe limit is hit", async () => {
  const calls: Call[] = [];
  const response = await handleServerTime(
    request("?site=srt"),
    dependencies(calls, undefined, { rpc: () => 17 }),
  );
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "17");
  assert.deepEqual(await response.json(), { error: "rate_limited", retry_after: 17 });
  assert.equal(calls.length, 0);
});

Deno.test("fails closed when the rate limiter is unavailable", async () => {
  const calls: Call[] = [];
  const deps = dependencies(calls);
  deps.rpc = () => Promise.reject(new Error("down"));
  const response = await handleServerTime(request("?site=srt"), deps);
  assert.equal(response.status, 503);
  assert.equal(calls.length, 0);
});

Deno.test("hashes the first forwarded client address with the salt", async () => {
  const hashes: string[] = [];
  for (const headers of [
    { "x-forwarded-for": "203.0.113.9, 10.0.0.1" },
    { "x-forwarded-for": "203.0.113.9" },
    { "x-forwarded-for": "198.51.100.7" },
  ]) {
    const rpcCalls: RpcCall[] = [];
    await handleServerTime(
      request("?site=srt", "GET", undefined, undefined, headers),
      dependencies([], undefined, { rpcCalls }),
    );
    hashes.push(String(rpcCalls[0].args.p_ip_hash));
  }
  assert.equal(hashes[0], hashes[1]);
  assert.notEqual(hashes[0], hashes[2]);
  assert.equal(hashes[0].includes("203.0.113.9"), false);
});

Deno.test("rejects sites outside the presets without fetching", async () => {
  for (const site of ["https://evil.example/", "constructor", "toString", ""]) {
    const calls: Call[] = [];
    const response = await handleServerTime(
      request(`?site=${encodeURIComponent(site)}`),
      dependencies(calls),
    );
    assert.equal(response.status, 400, site);
    assert.deepEqual(await response.json(), { error: "unknown_site" });
    assert.equal(calls.length, 0);
  }
});

Deno.test("lists presets by key, label, and host only", async () => {
  const response = await handleServerTime(request("?list=1"), dependencies());
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.sites.length, Object.keys(SITES).length);
  assert.deepEqual(body.sites[0], {
    key: "nol-ticket",
    label: SITES["nol-ticket"].label,
    host: "nol.interpark.com",
  });
  assert.equal(JSON.stringify(body).includes("https://"), false);
});

Deno.test("answers CORS preflight for allowed origins and refuses others", async () => {
  for (
    const origin of [
      "https://www.breadlab.ai",
      "https://breadlab.ai",
      "http://localhost:4000",
    ]
  ) {
    const response = await handleServerTime(
      request("?messages=ticket.melon.com", "OPTIONS", origin),
      dependencies([], []),
    );
    assert.equal(response.status, 204, origin);
    assert.equal(response.headers.get("access-control-allow-origin"), origin);
    assert.match(response.headers.get("access-control-allow-methods")!, /POST/);
    assert.equal(response.headers.get("access-control-allow-headers"), "content-type");
  }

  const calls: Call[] = [];
  const denied = await handleServerTime(
    request("?site=srt", "GET", "https://breadlab.ai.evil.example"),
    dependencies(calls),
  );
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get("access-control-allow-origin"), null);
  assert.equal(calls.length, 0);
});

Deno.test("rejects methods other than GET, POST, and OPTIONS", async () => {
  for (const method of ["PUT", "DELETE", "PATCH"]) {
    const response = await handleServerTime(
      request("?site=srt", method),
      dependencies([], []),
    );
    assert.equal(response.status, 405, method);
  }
  const postProbe = await handleServerTime(
    request("?site=srt", "POST", undefined, "{}"),
    dependencies([], []),
  );
  assert.equal(postProbe.status, 405);
});

Deno.test("rejects cached, dateless, and failed upstream responses", async () => {
  const cached = await handleServerTime(
    request("?site=srt"),
    dependencies([], [() => upstream(200, { age: "29978" })]),
  );
  assert.equal(cached.status, 502);
  assert.deepEqual(await cached.json(), { error: "upstream_cached" });

  const dateless = await handleServerTime(
    request("?site=srt"),
    dependencies([], [
      () => new Response(null, { status: 200 }),
      () => new Response(null, { status: 200 }),
    ]),
  );
  assert.equal(dateless.status, 502);
  assert.deepEqual(await dateless.json(), { error: "upstream_no_date" });

  const deps = dependencies();
  deps.fetch = () => Promise.reject(new TypeError("timed out"));
  const failed = await handleServerTime(request("?site=srt"), deps);
  assert.equal(failed.status, 502);
  assert.deepEqual(await failed.json(), { error: "upstream_unreachable" });
});

Deno.test("lists messages for a host through the service RPC", async () => {
  const rpcCalls: RpcCall[] = [];
  const rows = [{ id: 1, nickname: "익명", body: "안녕", created_at: "2026-12-16T00:00:00Z" }];
  const response = await handleServerTime(
    request("?messages=Ticket.Melon.com"),
    dependencies([], [], { rpcCalls, rpc: () => rows }),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { host: "ticket.melon.com", messages: rows });
  assert.deepEqual(rpcCalls, [{
    name: "server_time_list_messages",
    args: { p_host: "ticket.melon.com" },
  }]);
});

Deno.test("posts a cleaned message with the client hash", async () => {
  const rpcCalls: RpcCall[] = [];
  const response = await handleServerTime(
    request(
      "?messages=ticket.melon.com",
      "POST",
      "https://www.breadlab.ai",
      JSON.stringify({ nickname: "  ", body: " 다들\u0000  화이팅​ " }),
    ),
    dependencies([], [], {
      rpcCalls,
      rpc: (_name, args) => ({ id: 7, nickname: args.p_nickname, body: args.p_body }),
    }),
  );
  assert.equal(response.status, 201);
  assert.equal(rpcCalls[0].name, "server_time_post_message");
  assert.equal(rpcCalls[0].args.p_nickname, "익명");
  assert.equal(rpcCalls[0].args.p_body, "다들 화이팅");
  assert.equal(rpcCalls[0].args.p_host, "ticket.melon.com");
  assert.match(String(rpcCalls[0].args.p_ip_hash), /^[0-9a-f]{64}$/);
});

Deno.test("maps message rate limits and duplicates from the RPC", async () => {
  const post = (rpc: () => unknown) =>
    handleServerTime(
      request("?messages=ticket.melon.com", "POST", undefined, JSON.stringify({ body: "hi" })),
      dependencies([], [], { rpc }),
    );
  const limited = await post(() => ({ error: "rate_limited", retry_after: 42 }));
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "42");
  const duplicate = await post(() => ({ error: "duplicate" }));
  assert.equal(duplicate.status, 409);
});

Deno.test("validates message content", () => {
  assert.deepEqual(checkMessage({ body: "8시 정각 오픈 맞나요?" }), {
    nickname: "익명",
    body: "8시 정각 오픈 맞나요?",
  });
  assert.deepEqual(checkMessage({ body: "   " }), { error: "empty_message" });
  assert.deepEqual(checkMessage({ body: "가".repeat(101) }), { error: "message_too_long" });
  assert.equal("error" in checkMessage({ body: "가".repeat(100) }), false);
  assert.deepEqual(checkMessage({ nickname: "가".repeat(13), body: "hi" }), {
    error: "nickname_too_long",
  });
  for (
    const body of [
      "https://evil.example", "www.foo", "여기 bit.ly/abc", "example[.]com",
      "go to example (dot) com",
    ]
  ) assert.deepEqual(checkMessage({ body }), { error: "link_not_allowed" }, body);
  assert.deepEqual(checkMessage({ nickname: "site.com", body: "hi" }), {
    error: "link_not_allowed",
  });
  for (const body of ["씨 발", "F*U*C*K you", "ㅅㅂ 서버"]) {
    assert.deepEqual(checkMessage({ body }), { error: "profanity" }, body);
  }
  assert.equal("error" in checkMessage({ body: "1.5초 늦었어요. Good luck!" }), false);
});

Deno.test("rejects oversized and malformed message posts", async () => {
  const big = await handleServerTime(
    request("?messages=ticket.melon.com", "POST", undefined, "x".repeat(2001)),
    dependencies([], []),
  );
  assert.equal(big.status, 413);
  const bad = await handleServerTime(
    request("?messages=ticket.melon.com", "POST", undefined, "{"),
    dependencies([], []),
  );
  assert.equal(bad.status, 400);
  const badHost = await handleServerTime(
    request("?messages=localhost", "POST", undefined, JSON.stringify({ body: "hi" })),
    dependencies([], []),
  );
  assert.equal(badHost.status, 400);
});
