/**
 * v1.1.5 — the social-media-posting API nests every payload under `results`.
 *
 * The response bodies below copy the key structure GHL returned on
 * 2026-11-29 for location 7IYdMpQvOejcQmZdDjAQ (9 accounts, 5 posts) with
 * synthetic values. The upstream tool class read `data.accounts` /
 * `data.posts` / `data.post` and reported 0 accounts on every location.
 *
 * The router is driven through its real handler (manifest lookup, ajv,
 * dispatch, envelope) against a stub client, so no network and no upstream
 * package are needed: this runs in CI.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { createSocialReader } from "../src/routers/social.js";
import type { Upstream } from "../src/upstream.js";

const account = (i: number, platform: string, type: string) => ({
  id: `acct${i}_profile${i}`,
  oauthId: `oauth${i}`,
  profileId: `profile${i}`,
  locationId: "LOC",
  active: true,
  connectionSource: "location",
  facebookIgnoreMessages: false,
  name: `Account ${i}`,
  avatar: "https://example.invalid/a.png",
  platform,
  type,
  expire: "2027-01-01T00:00:00.000Z",
  isExpired: false,
  originId: `origin${i}`,
  meta: {},
  deleted: false,
  updatedAt: "2026-11-29T00:00:00.000Z",
  hasStatisticsPermissions: true,
  buildingStatistics: false,
  syncPosts: true,
  hideNativePosts: false,
});

const NINE = [
  account(1, "facebook", "page"),
  account(2, "facebook", "page"),
  account(3, "instagram", "profile"),
  account(4, "instagram", "profile"),
  account(5, "linkedin", "page"),
  account(6, "linkedin", "profile"),
  account(7, "linkedin", "page"),
  account(8, "tiktok", "business"),
  account(9, "youtube", "profile"),
];

const envelope = (results: unknown) => ({
  success: true,
  statusCode: 200,
  message: "Fetched Accounts",
  results,
  traceId: "trace-1",
});

const post = (i: number) => ({
  _id: `post${i}`,
  locationId: "LOC",
  platform: "linkedin",
  accountId: "acct5_profile5",
  summary: `Draft ${i}`,
  status: "draft",
  type: "post",
});

interface Calls {
  accounts: number;
  search: Record<string, unknown>[];
  get: string[];
}

/** Stub: client methods return `{ success, data: <raw body> }`, as upstream's wrapResponse does. */
function stubUpstream(bodies: {
  accounts?: unknown;
  search?: unknown;
  get?: unknown;
}): { upstream: Upstream; calls: Calls } {
  const calls: Calls = { accounts: 0, search: [], get: [] };
  const client = {
    getSocialAccounts: async () => {
      calls.accounts += 1;
      return { success: true, data: bodies.accounts };
    },
    searchSocialPosts: async (body: Record<string, unknown>) => {
      calls.search.push(body);
      return { success: true, data: bodies.search };
    },
    getSocialPost: async (postId: string) => {
      calls.get.push(postId);
      return { success: true, data: bodies.get };
    },
  };
  const socialMediaTools = {
    executeTool: async () => {
      throw new Error("tool class must not be used for accounts/posts reads");
    },
  };
  return {
    upstream: { client, socialMediaTools } as unknown as Upstream,
    calls,
  };
}

async function call(
  upstream: Upstream,
  operation: string,
  params: Record<string, unknown> = {},
  denied: readonly string[] = [],
): Promise<Record<string, unknown>> {
  const reader = createSocialReader(upstream, denied);
  const out = (await reader.handler({
    selectSchema: { operation, params },
  })) as { content: { type: string; text: string }[] };
  const first = out.content[0];
  assert.ok(first, "handler returned an empty content array");
  return JSON.parse(first.text) as Record<string, unknown>;
}

test("get-accounts reads results.accounts and results.groups", async () => {
  const groups = [
    { id: "g1", name: "Group 1", accountIds: ["acct1_profile1"] },
  ];
  const { upstream, calls } = stubUpstream({
    accounts: envelope({
      accounts: NINE,
      groups,
      total: 9,
      isIntegrationAvailable: true,
    }),
  });
  const res = await call(upstream, "get-accounts");
  assert.equal(calls.accounts, 1);
  assert.equal(res.success, true);
  assert.equal((res.accounts as unknown[]).length, 9);
  assert.deepEqual(res.accounts, NINE);
  assert.deepEqual(res.groups, groups);
  assert.equal(res.total, 9);
  assert.match(String(res.message), /9 social media accounts and 1 groups/);
});

test("get-accounts with 5 accounts and no groups (SMO shape)", async () => {
  const five = NINE.slice(0, 5).map((a, i) => ({ ...a, isExpired: i < 2 }));
  const { upstream } = stubUpstream({
    accounts: envelope({ accounts: five, groups: [], total: 5 }),
  });
  const res = await call(upstream, "get-accounts");
  assert.equal((res.accounts as unknown[]).length, 5);
  assert.deepEqual(res.groups, []);
});

test("get-accounts still reads the legacy top-level shape", async () => {
  const { upstream } = stubUpstream({
    accounts: { accounts: NINE.slice(0, 2), groups: [] },
  });
  const res = await call(upstream, "get-accounts");
  assert.equal((res.accounts as unknown[]).length, 2);
});

test("get-accounts fails loud on an unknown shape instead of reporting 0", async () => {
  const { upstream } = stubUpstream({
    accounts: { success: true, statusCode: 200, data: { items: NINE } },
  });
  await assert.rejects(
    call(upstream, "get-accounts"),
    (e: Error) =>
      /unexpected response shape/.test(e.message) &&
      /success, statusCode, data/.test(e.message),
  );
});

test("get-accounts reports a genuine empty location as 0, not an error", async () => {
  const { upstream } = stubUpstream({
    accounts: envelope({ accounts: [], groups: [], total: 0 }),
  });
  const res = await call(upstream, "get-accounts");
  assert.deepEqual(res.accounts, []);
});

test("search-posts reads results.posts and results.count, forwards filters", async () => {
  const posts = [1, 2, 3, 4, 5].map(post);
  const { upstream, calls } = stubUpstream({
    search: envelope({ posts, count: 42 }),
  });
  const res = await call(upstream, "search-posts", {
    fromDate: "2026-01-01T00:00:00.000Z",
    toDate: "2026-11-29T00:00:00.000Z",
    limit: 5,
    skip: 0,
    type: "all",
    accounts: "acct5_profile5",
  });
  assert.deepEqual(res.posts, posts);
  assert.equal(res.count, 42);
  assert.deepEqual(calls.search[0], {
    type: "all",
    accounts: "acct5_profile5",
    skip: "0",
    limit: "5",
    fromDate: "2026-01-01T00:00:00.000Z",
    toDate: "2026-11-29T00:00:00.000Z",
    includeUsers: "true",
    postType: undefined,
  });
});

test("search-posts fails loud on an unknown shape", async () => {
  const { upstream } = stubUpstream({ search: envelope({ items: [] }) });
  await assert.rejects(
    call(upstream, "search-posts", {
      fromDate: "2026-01-01T00:00:00.000Z",
      toDate: "2026-11-29T00:00:00.000Z",
    }),
    /unexpected response shape/,
  );
});

test("get-post reads results.post", async () => {
  const p = post(7);
  const { upstream, calls } = stubUpstream({ get: envelope({ post: p }) });
  const res = await call(upstream, "get-post", { postId: "post7" });
  assert.deepEqual(calls.get, ["post7"]);
  assert.deepEqual(res.post, p);
});

test("get-post fails loud when no post object comes back", async () => {
  const { upstream } = stubUpstream({ get: envelope({}) });
  await assert.rejects(
    call(upstream, "get-post", { postId: "post7" }),
    /unexpected response shape/,
  );
});

test("GHL_TOOL_DENY still strips read ops", async () => {
  const { upstream } = stubUpstream({});
  await assert.rejects(
    call(upstream, "get-accounts", {}, ["get-accounts"]),
    /get-accounts/,
  );
});
