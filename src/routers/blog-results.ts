/**
 * v1.1.6: blog create-post called on the client, with its answer normalised.
 *
 * Upstream `BlogTools.createBlogPost` reads `result.data.data._id`. On
 * 2026-11-29 (SalesMfast Demo location) the API created the post as DRAFT
 * and answered without a nested `data`, so upstream threw "Cannot read
 * properties of undefined (reading '_id')" AFTER the write had succeeded.
 * A caller that trusts that error retries and creates the post twice.
 *
 * We build the same body upstream builds, call `client.createBlogPost`, and
 * look for the created post under the keys GHL is known to use, falling back
 * to the body itself. An unknown shape throws naming the top-level keys
 * (never values) AND says the post may exist, so the caller reads back
 * before any retry. Issue: smorchestraai-code/salesmfast-ops-mcp#26.
 */

import type { Upstream } from "../upstream.js";

type Body = Record<string, unknown>;

function isObject(v: unknown): v is Body {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const hasId = (v: unknown): v is Body =>
  isObject(v) && (typeof v._id === "string" || typeof v.id === "string");

/** Keys GHL wraps a single blog post in, in the order we try them. */
const POST_KEYS = ["data", "blogPost", "post", "blog", "results"] as const;

/** The created post, wherever the answer puts it, or undefined. */
export function findCreatedPost(body: unknown): Body | undefined {
  if (!isObject(body)) return undefined;
  for (const k of POST_KEYS) {
    const v = body[k];
    if (hasId(v)) return v;
    // `{ results: { post: {...} } }` style double envelope.
    if (isObject(v)) {
      for (const k2 of POST_KEYS) {
        if (hasId(v[k2])) return v[k2] as Body;
      }
    }
  }
  return hasId(body) ? body : undefined;
}

export function normaliseCreatedPost(
  body: unknown,
  params: { title?: unknown; urlSlug?: unknown },
) {
  const post = findCreatedPost(body);
  if (!post) {
    const keys = isObject(body) ? Object.keys(body).join(", ") : typeof body;
    throw new Error(
      `[create-post] may have created slug "${String(params.urlSlug ?? "")}": ` +
        `read it back (get-posts, status DRAFT) before any retry. ` +
        `The answer had no post id; top-level keys: ${keys}.`,
    );
  }
  const id = String(post._id ?? post.id);
  return {
    success: true,
    blogPost: post,
    id,
    status: post.status,
    urlSlug: post.urlSlug ?? params.urlSlug,
    message: `Blog post "${String(params.title ?? "")}" created with ID: ${id}`,
  };
}

/** Same body upstream's BlogTools.createBlogPost builds (blog-tools.js:304-329). */
export function buildCreateBody(
  params: Record<string, unknown>,
  locationId: string,
): Record<string, unknown> {
  return {
    title: params.title,
    locationId,
    blogId: params.blogId,
    imageUrl: params.imageUrl,
    description: params.description,
    rawHTML: params.content,
    status: params.status || "DRAFT",
    imageAltText: params.imageAltText,
    categories: params.categories,
    tags: params.tags || [],
    author: params.author,
    urlSlug: params.urlSlug,
    canonicalLink: params.canonicalLink,
    publishedAt: params.publishedAt || new Date().toISOString(),
  };
}

/**
 * Returns the handler for a direct blog write, or undefined when the upstream
 * name is not one this module bypasses.
 */
export function directBlogWrite(
  upstream: Upstream,
  upstreamName: string,
): ((params: Record<string, unknown>) => Promise<unknown>) | undefined {
  if (upstreamName !== "create_blog_post") return undefined;
  return async (params) => {
    const body = buildCreateBody(
      params,
      upstream.client.getConfig().locationId,
    );
    const res = await upstream.client.createBlogPost(body);
    return normaliseCreatedPost(res.data, params);
  };
}
