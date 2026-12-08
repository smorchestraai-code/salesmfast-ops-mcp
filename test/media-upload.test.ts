/**
 * v1.1.7: upload-file sends a local file's bytes.
 *
 * HighLevel documents POST /medias/upload-file as multipart/form-data with a
 * binary `file` part, 25 MB at most, answering { fileId, url }. Until 1.1.6
 * `filePath` was ignored and `file` went out as plain text.
 *
 * Driven through the real router handler against a stub client, with real
 * files in a temp folder: no network, no upstream package, runs in CI.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { createMediaUpdater } from "../src/routers/media.js";
import type { Upstream } from "../src/upstream.js";

const dir = mkdtempSync(join(tmpdir(), "media-upload-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe]);
const png = join(dir, "card.png");
writeFileSync(png, BYTES);

/** `mediaTools` refuses a call with no `file`, as the upstream class does. */
function stub(
  answer: unknown = { fileId: "FILE1", url: "https://cdn.test/x" },
) {
  const sent: { url: string; form: FormData }[] = [];
  const tool: { op: string; params: Record<string, unknown> }[] = [];
  const client = {
    axiosInstance: {
      post: async (url: string, form: FormData) => {
        sent.push({ url, form });
        return { status: 200, data: answer };
      },
    },
  };
  const mediaTools = {
    executeTool: async (op: string, params: Record<string, unknown>) => {
      tool.push({ op, params });
      if (op === "upload_media_file" && !params.hosted && !params.file) {
        throw new Error("file is required when hosted=false or not specified");
      }
      return { success: true, fileId: "FILE1" };
    },
  };
  const upstream = { client, mediaTools } as unknown as Upstream;
  const call = async (operation: string, params?: Record<string, unknown>) => {
    const out = await createMediaUpdater(upstream, []).handler({
      selectSchema: { operation, ...(params ? { params } : {}) },
    });
    return JSON.parse(out.content[0]!.text) as Record<string, unknown>;
  };
  return { sent, tool, call };
}

for (const key of ["filePath", "file"] as const) {
  test(`upload-file sends the bytes of the file that ${key} names`, async () => {
    const { sent, call } = stub();
    const res = await call("upload-file", { [key]: png });
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.url, "/medias/upload-file");
    const part = sent[0]!.form.get("file");
    assert.ok(part instanceof File, "`file` must be a file part, not text");
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), BYTES);
    assert.equal(part.name, "card.png");
    assert.equal(part.type, "image/png");
    assert.equal(res.success, true);
    assert.equal(res.fileId, "FILE1");
    assert.equal(res.url, "https://cdn.test/x");
  });
}

test("upload-file passes name, parentId and contentType", async () => {
  const { sent, call } = stub();
  await call("upload-file", {
    filePath: png,
    name: "Q3/Q4 card",
    parentId: "FOLDER1",
    contentType: "image/jpeg",
  });
  const form = sent[0]!.form;
  assert.equal(form.get("name"), "Q3/Q4 card");
  assert.equal(form.get("parentId"), "FOLDER1");
  assert.equal((form.get("file") as File).type, "image/jpeg");
});

const secret = join(dir, "secret.env");
writeFileSync(secret, "TOKEN");
const disguised = join(dir, "disguised.png");
symlinkSync(secret, disguised);
const empty = join(dir, "empty.png");
writeFileSync(empty, "");
const big = join(dir, "big.png");
writeFileSync(big, "");
truncateSync(big, 25 * 1024 * 1024 + 1);
const folder = join(dir, "folder.png");
mkdirSync(folder);
const other = join(dir, "other.png");
writeFileSync(other, BYTES);

for (const [label, params, why] of [
  ["no source", {}, /filePath/],
  ["no params", undefined, /filePath/],
  ["a path that is not text", { filePath: 7 }, /filePath/],
  // The connector's folder is not the caller's: a relative path could name
  // a different file from the one a person approved.
  ["a relative path", { filePath: relative(process.cwd(), png) }, /absolute/],
  ["a missing file", { filePath: join(dir, "none.png") }, /no readable file/],
  ["a folder", { filePath: folder }, /not a file/],
  ["an empty file", { filePath: empty }, /empty/],
  ["a file over 25 MB", { filePath: big }, /25 MB/],
  ["a file that is not media", { filePath: secret }, /not an image/],
  [
    "a link to a file that is not media",
    { filePath: disguised },
    /not an image/,
  ],
  ["two different files", { filePath: png, file: other }, /two files/],
  [
    "a file and a fileUrl",
    { filePath: png, hosted: true, fileUrl: "https://x.test/a.png" },
    /not both/,
  ],
  [
    "a contentType that is not media",
    { filePath: png, contentType: "text/html" },
    /contentType/,
  ],
] as const) {
  test(`upload-file with ${label} is refused before any call`, async () => {
    const { sent, tool, call } = stub();
    await assert.rejects(call("upload-file", params), why);
    assert.equal(sent.length, 0);
    assert.equal(tool.length, 0);
  });
}

test("a refusal never repeats long text passed as `file`", async () => {
  const { call } = stub();
  await assert.rejects(
    call("upload-file", { file: "A".repeat(5000) }),
    (e: Error) => e.message.length < 400,
  );
});

test("an answer with no url says the file may exist, never success", async () => {
  const { sent, call } = stub({ message: "ok" });
  await assert.rejects(
    call("upload-file", { filePath: png }),
    /may exist.*get-files/,
  );
  assert.equal(sent.length, 1);
});

test("a hosted upload and delete-file still go through MediaTools", async () => {
  const { sent, tool, call } = stub();
  const hosted = { hosted: true, fileUrl: "https://cdn.test/a.png" };
  await call("upload-file", hosted);
  await call("delete-file", { id: "FILE1" });
  assert.equal(sent.length, 0);
  assert.deepEqual(tool[0], { op: "upload_media_file", params: hosted });
  assert.equal(tool[1]?.op, "delete_media_file");
});
