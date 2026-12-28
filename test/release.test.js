import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { withRelease } from "../dist/release.js";

const repo = "agentjido/jido_kiln";
const filename = "jido_kiln-linux-x86_64.tar.gz";
const revision = "a".repeat(40);
const tag = "v0.1.0";
const bytes = "test release";
const digest = (value) => createHash("sha256").update(value).digest("hex");
const sums = digest(bytes) + "  " + filename + "\n";
const asset = (name, body) => ({
  name,
  state: "uploaded",
  size: body.length,
  digest: "sha256:" + digest(body),
});

function stub(opts = {}) {
  let refs = 0;
  return async (bin, args) => {
    if (bin === "tar")
      return {
        "./KILN_REVISION": opts.manifest ?? revision,
        "./KILN_VERSION": "0.1.0",
        "./KILN_ARCH": "x86_64",
      }[args[2]];
    assert.equal(bin, "gh");
    if (args[0] === "release") {
      assert.deepEqual(args.slice(0, 5), [
        "release",
        "download",
        tag,
        "--repo",
        "github.com/" + repo,
      ]);
      const dir = args[args.indexOf("--dir") + 1];
      writeFileSync(join(dir, filename), opts.body ?? bytes);
      writeFileSync(join(dir, "SHA256SUMS"), opts.sums ?? sums);
      return "";
    }
    assert.deepEqual(args.slice(0, 3), ["api", "--hostname", "github.com"]);
    const base = "repos/" + repo;
    if (args[3] === base) return JSON.stringify({ id: 1512840237, full_name: opts.name ?? repo });
    if (args[3] === base + "/commits/refs/tags/" + tag)
      return JSON.stringify({ sha: opts.moved && ++refs === 2 ? "b".repeat(40) : revision });
    assert.equal(args[3], base + (opts.latest ? "/releases/latest" : "/releases/tags/" + tag));
    return JSON.stringify({
      id: 123,
      tag_name: tag,
      draft: false,
      prerelease: false,
      published_at: "2026-12-28",
      assets: [asset(filename, bytes), asset("SHA256SUMS", opts.sums ?? sums)],
      ...opts.release,
    });
  };
}

test("resolve latest or explicit release and remove the download after installation", async () => {
  for (const latest of [true, false]) {
    const path = await withRelease(
      latest ? undefined : tag,
      async (pkg) => {
        assert.deepEqual(pkg.source, { id: 123, tag, revision });
        assert.equal(pkg.hash, digest(bytes));
        assert.ok(existsSync(pkg.path));
        return pkg.path;
      },
      stub({ latest }),
    );
    assert.equal(existsSync(path), false);
  }
});
test("reject local archives, URLs, branches and nonstable tags before GitHub access", async () => {
  for (const arg of [
    "./release.tar.gz",
    "https://example.org/release",
    "main",
    "v0.1.0-rc1",
    "../v0.1.0",
    "v01.2.3",
  ]) {
    await assert.rejects(withRelease(arg, assert.fail, assert.fail), /stable vX.Y.Z/);
  }
});
test("reject the wrong project, an unpublished release, changed assets, or a moved tag before install", async () => {
  for (const opts of [
    { name: "other/jido_kiln" },
    { release: { draft: true } },
    { release: { prerelease: true } },
    { release: { published_at: null } },
    { release: { tag_name: "v0.1.1" } },
    { release: { assets: [] } },
    { manifest: "f".repeat(40) },
    { body: "TEST release" },
    { sums: "bad\n" },
    { moved: true },
  ]) {
    let used = false;
    await assert.rejects(
      withRelease(
        tag,
        async () => {
          used = true;
        },
        stub(opts),
      ),
      /Unexpected|Expected|invalid|mismatch|checksum|moved/,
    );
    assert.equal(used, false);
  }
});
test("remove private staging files even if installation fails", async () => {
  let path;
  await assert.rejects(
    withRelease(
      tag,
      async (pkg) => {
        path = pkg.path;
        throw Error("simulated failure");
      },
      stub(),
    ),
    /simulated/,
  );
  assert.equal(existsSync(path), false);
});
