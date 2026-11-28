/**
 * ghl-blog-reader + ghl-blog-updater routers (slice 9).
 *
 * 7 ops: 5 read (sites, posts, authors, categories, slug-check) + 2 write
 * (create + update post). `BlogTools.executeTool` (standard).
 */

import { operations } from "../operations.js";
import { createCategoryRouter } from "./factory.js";
import { directBlogWrite } from "./blog-results.js";
import type { Upstream } from "../upstream.js";
import type { RouterDef } from "./types.js";

const BLOG_READER_DESCRIPTION =
  "Read-only access to GoHighLevel blog: sites, posts, authors, categories, URL-slug availability check. " +
  "Operations: `get-sites`, `get-posts`, `get-authors`, `get-categories`, `check-url-slug`. " +
  "All operations are idempotent and side-effect-free; safe to auto-approve. " +
  'If the desired operation is unclear, call `ghl-toolkit-help { operation: "describe-operation", ' +
  'params: { router: "ghl-blog-reader", operation: "<name>" } }` for the full schema.';

const BLOG_UPDATER_DESCRIPTION =
  "Write access to GoHighLevel blog posts. " +
  "Operations: `create-post`, `update-post`. " +
  "Both mutate state — gate behind explicit confirmation; do NOT auto-approve. " +
  'If the desired operation is unclear, call `ghl-toolkit-help { operation: "describe-operation", ' +
  'params: { router: "ghl-blog-updater", operation: "<name>" } }` for the full schema.';

export function createBlogReader(
  upstream: Upstream,
  deniedOps: readonly string[],
): RouterDef {
  return createCategoryRouter({
    name: "ghl-blog-reader",
    description: BLOG_READER_DESCRIPTION,
    category: "blog",
    ops: operations.blog.reader,
    deniedOps,
    // v1.1.6 (#27): no status means every status. Until 1.1.5 this hook set
    // `status: "PUBLISHED"` on the belief that GHL returns 0 posts without a
    // filter. Read live on 2026-11-29 with no status: SalesMfast Demo listed
    // all 3 posts (1 PUBLISHED, 2 DRAFT), SMO's blog a full page of 50 (all DRAFT; PUBLISHED alone gave 0). The
    // default hid every draft, so a caller checking for its own draft read
    // "none". An empty or null status is dropped so it never reaches GHL.
    preValidate: (operation, params) => {
      if (
        operation === "get-posts" &&
        (params["status"] === null || params["status"] === "")
      ) {
        delete params["status"];
      }
    },
    dispatch: (op, params) => upstream.blogTools.executeTool(op, params),
  });
}

export function createBlogUpdater(
  upstream: Upstream,
  deniedOps: readonly string[],
): RouterDef {
  return createCategoryRouter({
    name: "ghl-blog-updater",
    description: BLOG_UPDATER_DESCRIPTION,
    category: "blog",
    ops: operations.blog.updater,
    deniedOps,
    // v1.1.6 (#26): create-post bypasses BlogTools, which throws after a
    // successful write (it reads `data.data._id`). See blog-results.ts.
    dispatch: (op, params) => {
      const direct = directBlogWrite(upstream, op);
      if (direct) return direct(params);
      return upstream.blogTools.executeTool(op, params);
    },
  });
}
