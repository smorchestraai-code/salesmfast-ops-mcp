/**
 * v1.1.7: social create-post answer and LinkedIn document carousel.
 *
 * The answer shape is the one HighLevel documents for
 * POST /social-media-posting/{locationId}/posts in both published specs
 * (GoHighLevel/highlevel-api-docs: apps/social-media-posting.json and
 * apps/v3/social-planner-v3.json): { success, statusCode, message,
 * results: { post: { _id } } }. `linkedinPostDetails` exists only in v3.
 *
 * Driven through the real router handler against a stub client: no network,
 * no upstream package, runs in CI. All values are synthetic.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { parseEnv } from "../src/env.js";
import { createSocialUpdater } from "../src/routers/social.js";
import type { Upstream } from "../src/upstream.js";

const POST = { _id: "POST1", status: "draft", summary: "Hello", postId: "" };
const CREATED = {
  success: true,
  statusCode: 201,
  message: "Created Post",
  results: { post: POST },
};
const PARAMS = {
  accountIds: ["ACCT1"],
  summary: "Hello",
  type: "post",
  status: "draft",
};
const CAROUSEL = { postAsPdf: true, pdfTitle: "Five signals" };

interface Sent {
  url: string;
  body: Record<string, unknown>;
  headers: Record<string, string>;
}

/**
 * `socialMediaTools` behaves as the upstream class does on the same answer
 * (it keeps ten fields and reads `data.post`), so these tests fail on 1.1.6
 * for the reason a caller saw, not on a missing stub.
 */
function stub(answer: unknown, defaultUserId = "USER1") {
  const sent: Sent[] = [];
  const tool: string[] = [];
  const record = (
    url: string,
    body: Record<string, unknown>,
    config?: { headers?: Record<string, string> },
  ) => {
    // What goes over the wire: undefined keys disappear.
    sent.push({
      url,
      body: JSON.parse(JSON.stringify(body)),
      headers: config?.headers ?? {},
    });
    return { status: 201, data: answer };
  };
  const client = {
    getConfig: () => ({ locationId: "LOC" }),
    axiosInstance: {
      post: async (
        url: string,
        body: Record<string, unknown>,
        config?: { headers?: Record<string, string> },
      ) => record(url, body, config),
    },
  };
  const socialMediaTools = {
    executeTool: async (op: string, p: Record<string, unknown>) => {
      tool.push(op);
      if (op !== "create_social_post") return { success: true };
      const { accountIds, summary, media, status, type } = p;
      record("/social-media-posting/LOC/posts", {
        accountIds,
        summary,
        media,
        status,
        type,
      });
      return { success: true, post: (answer as { post?: unknown }).post };
    },
  };
  const upstream = { client, socialMediaTools } as unknown as Upstream;
  const call = async (operation: string, params: Record<string, unknown>) => {
    const out = await createSocialUpdater(upstream, [], defaultUserId).handler({
      selectSchema: { operation, params },
    });
    return JSON.parse(out.content[0]!.text) as Record<string, unknown>;
  };
  return { sent, tool, call };
}

test("create-post returns the id from the documented results.post answer", async () => {
  const { sent, call } = stub(CREATED);
  const res = await call("create-post", PARAMS);
  assert.equal(res.success, true);
  assert.equal(res.id, "POST1");
  assert.equal(res.status, "draft");
  assert.deepEqual(res.post, POST, "`post` keeps its place in the answer");
  assert.equal(sent.length, 1, "exactly one write");
});

test("create-post still reads a flat `post` answer", async () => {
  const { call } = stub({ post: POST });
  assert.equal((await call("create-post", PARAMS)).id, "POST1");
});

for (const [label, answer] of [
  ["no post", { success: true, statusCode: 201, message: "ok", results: {} }],
  // `postId` is the network's own id: withdrawing by it would miss the post.
  ["only a network postId", { results: { post: { postId: "NETWORK1" } } }],
  ["an empty _id", { results: { post: { _id: "" } } }],
  ["an empty body", ""],
] as const) {
  test(`create-post with ${label} says the post may exist, never success`, async () => {
    const { sent, call } = stub(answer);
    await assert.rejects(call("create-post", PARAMS), (e: Error) => {
      assert.match(e.message, /may exist/);
      assert.match(e.message, /search-posts/);
      assert.match(e.message, /before any retry/);
      return true;
    });
    assert.equal(sent.length, 1, "no retry inside the router");
  });
}

test("create-post sends linkedinPostDetails, under API version v3", async () => {
  const { sent, call } = stub(CREATED);
  await call("create-post", { ...PARAMS, linkedinPostDetails: CAROUSEL });
  assert.deepEqual(sent[0]?.body.linkedinPostDetails, CAROUSEL);
  assert.equal(sent[0]?.headers.Version, "v3");
});

test("a plain post sends the same body, path and API version as 1.1.6", async () => {
  const { sent, call } = stub(CREATED);
  const media = [{ url: "https://cdn.example.test/a.png", type: "image/png" }];
  const rest = {
    media,
    scheduleDate: "2030-01-01T00:00:00Z",
    followUpComment: "c",
    tags: ["T1"],
    categoryId: "C1",
    userId: "U1",
  };
  // GHL answers 422 when the body carries locationId (it is in the path).
  await call("create-post", { ...PARAMS, ...rest, locationId: "OTHER" });
  assert.equal(sent[0]?.url, "/social-media-posting/LOC/posts");
  assert.deepEqual(sent[0]?.body, { ...PARAMS, ...rest });
  assert.equal("Version" in (sent[0]?.headers ?? {}), false);
});

for (const [label, details] of [
  ["no pdfTitle", { postAsPdf: true }],
  ["a blank pdfTitle", { postAsPdf: true, pdfTitle: "  " }],
  ["a 101-character pdfTitle", { postAsPdf: true, pdfTitle: "x".repeat(101) }],
  ["text in place of the object", '{"postAsPdf":true}'],
] as const) {
  test(`a carousel with ${label} is refused before any write`, async () => {
    const { sent, call } = stub(CREATED);
    await assert.rejects(
      call("create-post", { ...PARAMS, linkedinPostDetails: details }),
      /linkedinPostDetails/,
    );
    assert.equal(sent.length, 0);
  });
}

test("the other social writes still go through SocialMediaTools", async () => {
  const { tool, call } = stub(CREATED);
  await call("delete-post", { postId: "POST1" });
  assert.deepEqual(tool, ["delete_social_post"]);
});

for (const given of [undefined, null, ""]) {
  test(`create-post with userId ${JSON.stringify(given)} sends the connector's own user`, async () => {
    const { sent, call } = stub(CREATED);
    await call("create-post", { ...PARAMS, userId: given });
    assert.equal(sent[0]!.body.userId, "USER1");
  });
}

test("a carousel gets the connector's own user too", async () => {
  const { sent, call } = stub(CREATED);
  await call("create-post", { ...PARAMS, linkedinPostDetails: CAROUSEL });
  assert.equal(sent[0]!.body.userId, "USER1");
});

test("a userId in the call wins over the setting", async () => {
  const { sent, call } = stub(CREATED);
  await call("create-post", { ...PARAMS, userId: "USER2" });
  assert.equal(sent[0]!.body.userId, "USER2");
});

test("with no userId anywhere, create-post names the setting and sends nothing", async () => {
  const { sent, call } = stub(CREATED, "");
  await assert.rejects(call("create-post", PARAMS), /GHL_USER_ID/);
  assert.equal(sent.length, 0);
});

test("GHL_USER_ID is optional and trimmed", () => {
  const base = { GHL_API_KEY: "k", GHL_LOCATION_ID: "LOC" };
  assert.equal(parseEnv(base).userId, "");
  assert.equal(parseEnv({ ...base, GHL_USER_ID: " USER1 " }).userId, "USER1");
});
