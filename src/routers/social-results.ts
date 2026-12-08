/**
 * v1.1.5 — direct social reads with `results` normalisation.
 *
 * The social-media-posting API answers every read as
 *   { success, statusCode, message, results: { ... }, traceId }
 * Upstream `SocialMediaTools` reads `data.accounts`, `data.posts` and
 * `data.post`, one level too shallow, so `get-accounts` reported 0 accounts
 * on every location (live check 2026-11-29: the same key returns 9 on EO,
 * 5 on SMO). We call the client methods (which build the right URLs) and
 * read `results`, falling back to the top-level shape in case GHL flattens
 * it again.
 *
 * An unknown shape throws, naming the top-level keys (never values). A
 * silent 0 is how this bug hid for three weeks.
 */

import type { Upstream } from "../upstream.js";

type Body = Record<string, unknown>;

export function isObject(v: unknown): v is Body {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** `results` when GHL nests the payload, else the body itself. */
export function payload(body: unknown): Body | undefined {
  if (!isObject(body)) return undefined;
  return isObject(body.results) ? body.results : body;
}

function shapeError(op: string, expected: string, body: unknown): Error {
  const keys = isObject(body) ? Object.keys(body).join(", ") : typeof body;
  const inner =
    isObject(body) && isObject(body.results)
      ? `; results keys: ${Object.keys(body.results).join(", ")}`
      : "";
  return new Error(
    `[${op}] unexpected response shape: expected ${expected}; top-level keys: ${keys}${inner}`,
  );
}

export function normaliseAccounts(body: unknown) {
  const p = payload(body);
  if (!p || !Array.isArray(p.accounts)) {
    throw shapeError("get-accounts", "results.accounts[]", body);
  }
  const accounts = p.accounts as unknown[];
  const groups = Array.isArray(p.groups) ? (p.groups as unknown[]) : [];
  const total = typeof p.total === "number" ? p.total : accounts.length;
  return {
    success: true,
    accounts,
    groups,
    total,
    message: `Retrieved ${accounts.length} social media accounts and ${groups.length} groups`,
  };
}

export function normalisePosts(body: unknown) {
  const p = payload(body);
  if (!p || !Array.isArray(p.posts)) {
    throw shapeError("search-posts", "results.posts[]", body);
  }
  const posts = p.posts as unknown[];
  const count = typeof p.count === "number" ? p.count : posts.length;
  return {
    success: true,
    posts,
    count,
    message: `Found ${count} social media posts`,
  };
}

export function normalisePost(body: unknown, postId: string) {
  const p = payload(body);
  if (!p || !isObject(p.post)) {
    throw shapeError("get-post", "results.post{}", body);
  }
  return {
    success: true,
    post: p.post,
    message: `Retrieved social media post ${postId}`,
  };
}

const str = (v: unknown): string | undefined =>
  v === undefined || v === null ? undefined : String(v);

/**
 * Returns the handler for a direct read, or undefined when the upstream
 * name is not one of the three bypassed reads.
 */
export function directSocialRead(
  upstream: Upstream,
  upstreamName: string,
): ((params: Record<string, unknown>) => Promise<unknown>) | undefined {
  switch (upstreamName) {
    case "get_social_accounts":
      return async () =>
        normaliseAccounts((await upstream.client.getSocialAccounts()).data);
    case "search_social_posts":
      // Same body upstream's SocialMediaTools.searchSocialPosts builds.
      return async (params) =>
        normalisePosts(
          (
            await upstream.client.searchSocialPosts({
              type: params.type,
              accounts: params.accounts,
              skip: str(params.skip),
              limit: str(params.limit),
              fromDate: params.fromDate,
              toDate: params.toDate,
              includeUsers: str(params.includeUsers) || "true",
              postType: params.postType,
            })
          ).data,
        );
    case "get_social_post":
      return async (params) => {
        const postId = String(params.postId);
        return normalisePost(
          (await upstream.client.getSocialPost(postId)).data,
          postId,
        );
      };
    default:
      return undefined;
  }
}
