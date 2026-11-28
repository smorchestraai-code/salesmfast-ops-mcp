/**
 * v1.1.6: blog create-post answer (#26) and get-posts status (#27).
 *
 * #26: on 2026-11-29 the API created a DRAFT post on the SalesMfast Demo
 * location and upstream BlogTools then threw "Cannot read properties of
 * undefined (reading '_id')", because it reads `data.data._id`. The router
 * now calls the client and finds the post id wherever the answer puts it.
 *
 * #27: the reader forced `status: "PUBLISHED"` when none was passed. Read
 * live the same day, the API lists every status when none is passed, so the
 * default hid every draft.
 *
 * Driven through the real router handlers (manifest, ajv, dispatch,
 * envelope) against a stub client: no network, runs in CI.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { createBlogReader, createBlogUpdater } from "../src/routers/blog.js";
import { findCreatedPost } from "../src/routers/blog-results.js";
import type { Upstream } from "../src/upstream.js";

const POST = {
  _id: "6b0b508e6cd85169322350ff",
  title: "Probe draft",
  urlSlug: "probe-draft",
  status: "DRAFT",
  blogId: "BLOG1",
};

const CREATE_PARAMS = {
  title: "Probe draft",
  blogId: "BLOG1",
  content: "<p>x</p>",
  description: "d",
  imageUrl: "https://example.invalid/a.png",
  imageAltText: "a",
  urlSlug: "probe-draft",
  author: "AUTH1",
  categories: ["CAT1"],
};

interface Calls {
  create: Record<string, unknown>[];
  tool: { op: string; params: Record<string, unknown> }[];
}

function stubUpstream(createBody: unknown): {
  upstream: Upstream;
  calls: Calls;
} {
  const calls: Calls = { create: [], tool: [] };
  const client = {
    getConfig: () => ({
      locationId: "LOC",
      accessToken: "",
      baseUrl: "",
      version: "",
    }),
    createBlogPost: async (body: Record<string, unknown>) => {
      calls.create.push(body);
      return { success: true, data: createBody };
    },
  };
  const blogTools = {
    executeTool: async (op: string, params: Record<string, unknown>) => {
      calls.tool.push({ op, params: { ...params } });
      return { success: true, posts: [], count: 0 };
    },
  };
  return { upstream: { client, blogTools } as unknown as Upstream, calls };
}

async function run(
  handler: (input: unknown) => Promise<unknown>,
  operation: string,
  params: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const out = (await handler({ selectSchema: { operation, params } })) as {
    content: { type: string; text: string }[];
  };
  const first = out.content[0];
  assert.ok(first, "handler returned an empty content array");
  return JSON.parse(first.text) as Record<string, unknown>;
}

for (const [label, body] of [
  ["blogPost wrapper", { blogPost: POST, traceId: "t" }],
  ["data wrapper", { data: POST }],
  ["results.post wrapper", { results: { post: POST } }],
  ["bare post", POST],
] as const) {
  test(`create-post returns the id from a ${label}`, async () => {
    const { upstream, calls } = stubUpstream(body);
    const res = await run(
      createBlogUpdater(upstream, []).handler,
      "create-post",
      CREATE_PARAMS,
    );
    assert.equal(res.success, true);
    assert.equal(res.id, POST._id);
    assert.equal(res.status, "DRAFT");
    assert.equal(
      calls.tool.length,
      0,
      "BlogTools must not be used for create-post",
    );
    assert.equal(calls.create.length, 1, "exactly one write");
  });
}

test("create-post sends upstream's body: DRAFT by default, content as rawHTML, location injected", async () => {
  const { upstream, calls } = stubUpstream({ blogPost: POST });
  await run(
    createBlogUpdater(upstream, []).handler,
    "create-post",
    CREATE_PARAMS,
  );
  const sent = calls.create[0];
  assert.ok(sent);
  assert.equal(sent.status, "DRAFT");
  assert.equal(sent.rawHTML, "<p>x</p>");
  assert.equal(sent.locationId, "LOC");
  assert.equal(sent.urlSlug, "probe-draft");
  assert.deepEqual(sent.tags, []);
  assert.equal(typeof sent.publishedAt, "string");
});

test("create-post keeps an explicit status", async () => {
  const { upstream, calls } = stubUpstream({
    blogPost: { ...POST, status: "PUBLISHED" },
  });
  await run(createBlogUpdater(upstream, []).handler, "create-post", {
    ...CREATE_PARAMS,
    status: "PUBLISHED",
  });
  assert.equal(calls.create[0]?.status, "PUBLISHED");
});

test("create-post with an answer that holds no id says the post may exist and names the slug", async () => {
  const { upstream, calls } = stubUpstream({ traceId: "t", message: "ok" });
  await assert.rejects(
    run(createBlogUpdater(upstream, []).handler, "create-post", CREATE_PARAMS),
    (e: Error) => {
      assert.match(e.message, /may have created/);
      assert.match(e.message, /probe-draft/);
      assert.match(e.message, /traceId, message/);
      return true;
    },
  );
  assert.equal(calls.create.length, 1, "no retry inside the router");
});

test("findCreatedPost ignores objects with no id", () => {
  assert.equal(findCreatedPost({ data: { title: "no id" } }), undefined);
  assert.equal(findCreatedPost(null), undefined);
  assert.equal(findCreatedPost([POST]), undefined);
});

test("update-post still goes through BlogTools", async () => {
  const { upstream, calls } = stubUpstream({});
  await run(createBlogUpdater(upstream, []).handler, "update-post", {
    postId: "P1",
    blogId: "BLOG1",
    title: "t",
  }).catch(() => undefined);
  assert.equal(calls.create.length, 0);
  assert.equal(calls.tool[0]?.op, "update_blog_post");
});

test("get-posts with no status sends no status (every status listed)", async () => {
  const { upstream, calls } = stubUpstream({});
  await run(createBlogReader(upstream, []).handler, "get-posts", {
    blogId: "BLOG1",
  });
  assert.equal(calls.tool[0]?.op, "get_blog_posts");
  assert.equal("status" in (calls.tool[0]?.params ?? {}), false);
});

test("get-posts drops an empty status", async () => {
  const { upstream, calls } = stubUpstream({});
  await run(createBlogReader(upstream, []).handler, "get-posts", {
    blogId: "BLOG1",
    status: "",
  });
  assert.equal("status" in (calls.tool[0]?.params ?? {}), false);
});

test("get-posts passes an explicit status through", async () => {
  const { upstream, calls } = stubUpstream({});
  await run(createBlogReader(upstream, []).handler, "get-posts", {
    blogId: "BLOG1",
    status: "DRAFT",
  });
  assert.equal(calls.tool[0]?.params.status, "DRAFT");
});
