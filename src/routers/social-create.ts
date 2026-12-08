/**
 * v1.1.7: social create-post called on the API client.
 *
 * Upstream SocialMediaTools.createSocialPost had two faults:
 *   1. it copies ten fields, so `linkedinPostDetails` never left the machine
 *      and a PDF carousel went out as loose images;
 *   2. it reads `data.post`, but the API answers `{ results: { post } }`, so
 *      a created post came back as success with no id to withdraw it by.
 *
 * `userId`: HighLevel answers 422 to a post with none, drafts included (live,
 * 8 Dec 2026). A call without one gets GHL_USER_ID; with neither, nothing is
 * sent. A userId in the call always wins.
 *
 * API version: `linkedinPostDetails` is only in HighLevel's v3 spec
 * (apps/v3/social-planner-v3.json), so a call that carries it sends
 * `Version: v3`. Every other post keeps the client's 2021-07-28.
 */

import { invalidParams } from "../errors.js";
import { isObject, payload } from "./social-results.js";
import type { Upstream } from "../upstream.js";

/** The ten fields upstream sends, plus linkedinPostDetails. Never locationId: it is in the path, and the API answers 422 when the body repeats it. */
const POST_FIELDS = [
  "accountIds",
  "summary",
  "media",
  "status",
  "scheduleDate",
  "followUpComment",
  "type",
  "tags",
  "categoryId",
  "userId",
  "linkedinPostDetails",
] as const;

const PDF_TITLE_MAX = 100;

/** HighLevel skips most checks on a draft, so a bad carousel would only fail at publish time. */
function checkLinkedinDetails(details: unknown): void {
  if (!isObject(details)) {
    throw invalidParams("linkedinPostDetails must be an object");
  }
  if (details.postAsPdf !== true) return;
  const title = details.pdfTitle;
  if (
    typeof title !== "string" ||
    title.trim() === "" ||
    title.length > PDF_TITLE_MAX
  ) {
    throw invalidParams(
      `linkedinPostDetails.postAsPdf needs pdfTitle, 1 to ${PDF_TITLE_MAX} characters`,
    );
  }
}

export async function createSocialPost(
  upstream: Upstream,
  params: Record<string, unknown>,
  defaultUserId: string,
): Promise<unknown> {
  const body: Record<string, unknown> = {};
  for (const k of POST_FIELDS) {
    if (params[k] !== undefined) body[k] = params[k];
  }
  if (body.userId === undefined || body.userId === null || body.userId === "") {
    if (!defaultUserId) {
      throw invalidParams(
        "create-post needs a userId: HighLevel refuses a post without one. " +
          "Set GHL_USER_ID in the connector's settings, or pass userId. Nothing was sent.",
      );
    }
    body.userId = defaultUserId;
  }
  const carriesV3 = body.linkedinPostDetails !== undefined;
  if (carriesV3) checkLinkedinDetails(body.linkedinPostDetails);

  const { locationId } = upstream.client.getConfig();
  const { data } = await upstream.client.axiosInstance.post<unknown>(
    `/social-media-posting/${locationId}/posts`,
    body,
    carriesV3 ? { headers: { Version: "v3" } } : undefined,
  );

  // Only `_id` is the planner's id. The post's own `postId` is the network's.
  const post = payload(data)?.post;
  if (!isObject(post) || typeof post._id !== "string" || post._id === "") {
    throw new Error(
      "[create-post] no post id in the answer. The post may exist: " +
        "look with search-posts before any retry.",
    );
  }
  return {
    success: true,
    id: post._id,
    status: post.status,
    post,
    message: `Social media post created with ID: ${post._id}`,
  };
}
