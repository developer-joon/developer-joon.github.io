import assert from "node:assert/strict";
import {
  handleServerTime,
  type ServerTimeDependencies,
  SITES,
} from "./index.ts";

const DATE = "Wed, 16 Dec 2026 10:58:30 GMT";

function upstream(status = 200, headers: Record<string, string> = {}) {
  return new Response(null, { status, headers: { date: DATE, ...headers } });
}

function dependencies(
  calls: { url: string; init: RequestInit }[] = [],
  responses: (() => Response)[] = [() => upstream()],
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
  };
}

function request(query: string, method = "GET", origin?: string): Request {
  const headers = new Headers();
  if (origin) headers.set("origin", origin);
  return new Request(
    `https://project.supabase.co/functions/v1/server-time${query}`,
    { method, headers },
  );
}

Deno.test("returns the upstream Date header with server-side timings", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const response = await handleServerTime(
    request("?site=ticketlink", "GET", "https://www.breadlab.ai"),
    dependencies(calls),
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(
    response.headers.get("access-control-allow-origin"),
    "https://www.breadlab.ai",
  );
  assert.deepEqual(await response.json(), {
    site: "ticketlink",
    label: SITES.ticketlink.label,
    method: "HEAD",
    serverDate: DATE,
    serverEpochMs: Date.parse(DATE),
    fetchStartedAt: 1_010,
    fetchEndedAt: 1_020,
    functionNow: 1_030,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, SITES.ticketlink.url);
  assert.equal(calls[0].init.method, "HEAD");
  assert.equal(calls[0].init.redirect, "manual");
});

Deno.test("falls back to GET when HEAD is not allowed", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const response = await handleServerTime(
    request("?site=korail"),
    dependencies(calls, [() => upstream(405), () => upstream(200)]),
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.method, "GET");
  assert.equal(body.fetchStartedAt, 1_030);
  assert.deepEqual(calls.map((call) => call.init.method), ["HEAD", "GET"]);
});

Deno.test("never forwards caller input to the upstream URL", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const response = await handleServerTime(
    request("?site=srt&url=https://evil.example/&path=/admin"),
    dependencies(calls),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(calls.map((call) => call.url), [SITES.srt.url]);
});

Deno.test("rejects sites outside the allowlist without fetching", async () => {
  for (const site of ["https://evil.example/", "constructor", "toString", ""]) {
    const calls: { url: string; init: RequestInit }[] = [];
    const response = await handleServerTime(
      request(`?site=${encodeURIComponent(site)}`),
      dependencies(calls),
    );
    assert.equal(response.status, 400, site);
    assert.deepEqual(await response.json(), { error: "unknown_site" });
    assert.equal(calls.length, 0);
  }
});

Deno.test("lists allowlisted sites by key and label only", async () => {
  const response = await handleServerTime(request("?list=1"), dependencies());
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.sites.length, Object.keys(SITES).length);
  assert.deepEqual(body.sites[0], {
    key: "nol-ticket",
    label: SITES["nol-ticket"].label,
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
      request("?site=srt", "OPTIONS", origin),
      dependencies([], []),
    );
    assert.equal(response.status, 204, origin);
    assert.equal(response.headers.get("access-control-allow-origin"), origin);
  }

  const calls: { url: string; init: RequestInit }[] = [];
  const denied = await handleServerTime(
    request("?site=srt", "GET", "https://breadlab.ai.evil.example"),
    dependencies(calls),
  );
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get("access-control-allow-origin"), null);
  assert.equal(calls.length, 0);
});

Deno.test("rejects methods other than GET and OPTIONS", async () => {
  for (const method of ["POST", "PUT", "DELETE"]) {
    const response = await handleServerTime(
      request("?site=srt", method),
      dependencies([], []),
    );
    assert.equal(response.status, 405, method);
  }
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
