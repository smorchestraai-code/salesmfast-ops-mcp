/**
 * v1.1.7: upload-file sends a local file's bytes.
 *
 * HighLevel takes POST /medias/upload-file as multipart/form-data with a
 * binary `file` part (25 MB at most). Upstream MediaTools never reads
 * `filePath`, and its client appends `file` as a string, so the path itself
 * went out as text and no file did.
 *
 * `filePath` (or `file`, the same thing) names a file on the machine that
 * runs this connector. The library gives every file a public URL, so the
 * checks below run before anything is read or sent:
 *   - absolute path only: this process's folder is not the caller's, so a
 *     relative path could name a different file from the approved one;
 *   - the real file behind any link must carry a media extension, so a key
 *     or an .env file never leaves by this door.
 *
 * A hosted upload (`hosted: true` with `fileUrl`) is unchanged.
 */

import { readFileSync, realpathSync, statSync } from "node:fs";
import { basename, extname, isAbsolute } from "node:path";
import { invalidParams } from "../errors.js";
import type { Upstream } from "../upstream.js";

const MAX_BYTES = 25 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 120_000;

const MEDIA_TYPES: Readonly<Record<string, string>> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".pdf": "application/pdf",
};

const refuse = (why: string) =>
  invalidParams(`[upload-file] nothing was sent: ${why}`);

const given = (v: unknown): boolean =>
  v !== undefined && v !== null && v !== "";

/** The one local path the call names, or undefined when it names none. */
function localSource(params: Record<string, unknown>): string | undefined {
  const named = [params.filePath, params.file].filter(given);
  if (named.length === 0) return undefined;
  if (named.some((v) => typeof v !== "string")) {
    throw refuse("`filePath` must be text, the absolute path of a local file.");
  }
  if (new Set(named).size > 1) {
    throw refuse("`filePath` and `file` name two files; give one.");
  }
  return named[0] as string;
}

function readMedia(path: string): {
  bytes: Buffer;
  name: string;
  type: string;
} {
  const shown = path.length > 120 ? `${path.slice(0, 120)}...` : path;
  if (!isAbsolute(path)) {
    throw refuse(`"${shown}" is not an absolute path; give the full path.`);
  }
  let real: string;
  let bytes: Buffer;
  let type: string | undefined;
  try {
    real = realpathSync(path);
    const stat = statSync(real);
    if (!stat.isFile()) throw refuse(`"${shown}" is not a file.`);
    type = MEDIA_TYPES[extname(real).toLowerCase()];
    if (!type) {
      throw refuse(`"${shown}" is not an image, video, audio or PDF file.`);
    }
    if (stat.size === 0) throw refuse(`"${shown}" is empty.`);
    if (stat.size > MAX_BYTES) {
      throw refuse(`"${shown}" is over HighLevel's 25 MB upload limit.`);
    }
    bytes = readFileSync(real);
  } catch (e) {
    // A refusal above passes through; a filesystem error carries a `syscall`.
    if (!(e as NodeJS.ErrnoException).syscall) throw e;
    throw refuse(`no readable file at "${shown}" on the connector's machine.`);
  }
  return { bytes, name: basename(path), type };
}

export async function uploadMedia(
  upstream: Upstream,
  params: Record<string, unknown>,
): Promise<unknown> {
  const path = localSource(params);
  if (path === undefined) {
    if (params.hosted === true && given(params.fileUrl)) {
      return upstream.mediaTools.executeTool("upload_media_file", params);
    }
    throw refuse(
      "give `filePath` (absolute path of a local file), or `hosted: true` with `fileUrl`.",
    );
  }
  if (params.hosted === true || given(params.fileUrl)) {
    throw refuse("give a local file or a hosted `fileUrl`, not both.");
  }

  const media = readMedia(path);
  if (given(params.contentType)) {
    const type = String(params.contentType);
    if (!Object.values(MEDIA_TYPES).includes(type)) {
      throw refuse("`contentType` is not an image, video, audio or PDF type.");
    }
    media.type = type;
  }

  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array(media.bytes)], { type: media.type }),
    media.name,
  );
  if (given(params.name)) form.append("name", String(params.name));
  if (given(params.parentId)) form.append("parentId", String(params.parentId));

  const { data } = await upstream.client.axiosInstance.post<unknown>(
    "/medias/upload-file",
    form,
    {
      headers: { "Content-Type": "multipart/form-data" },
      timeout: UPLOAD_TIMEOUT_MS,
    },
  );
  const answer = (typeof data === "object" && data !== null ? data : {}) as {
    fileId?: unknown;
    url?: unknown;
  };
  if (!given(answer.fileId) || !given(answer.url)) {
    throw new Error(
      "[upload-file] no fileId and url in the answer. The file may exist: " +
        "look with get-files before any retry.",
    );
  }
  return {
    success: true,
    fileId: answer.fileId,
    url: answer.url,
    message: `File uploaded successfully with ID: ${String(answer.fileId)}`,
  };
}
