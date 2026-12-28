import { createHash } from "node:crypto";
import { createReadStream, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse, Problem, run, type Run } from "./core.js";

const repo = "agentjido/jido_kiln";
const archive = "jido_kiln-linux-x86_64.tar.gz";
const sums = "SHA256SUMS";
export const tagPattern = /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
type Asset = { name: string; state: string; digest: string; size: number };
type Release = {
  id: number;
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  published_at: string;
  assets: Asset[];
};
export type Source = { tag: string; revision: string; id: number };
type Package = { source: Source; hash: string; path: string };

function asset(release: Release, name: string) {
  const matches = release.assets.filter((a) => a.name === name);
  const item = matches[0];
  if (
    matches.length !== 1 ||
    item.state !== "uploaded" ||
    !/^sha256:[a-f0-9]{64}$/.test(item.digest) ||
    !Number.isSafeInteger(item.size) ||
    item.size <= 0 ||
    item.size > (name === sums ? 4096 : 512 * 1024 * 1024)
  )
    throw new Problem("Missing or invalid GitHub release asset " + name + ".");
  return item;
}

async function verify(file: string, expected: Asset) {
  if (statSync(file).size !== expected.size) throw new Problem("Release asset size mismatch.");
  const sha = createHash("sha256");
  for await (const chunk of createReadStream(file)) sha.update(chunk);
  const digest = sha.digest("hex");
  if ("sha256:" + digest !== expected.digest) throw new Problem("Release asset digest mismatch.");
  return digest;
}

export async function withRelease<T>(
  requested: string | undefined,
  use: (pkg: Package) => Promise<T>,
  exec: Run = run,
) {
  if (requested !== undefined && !tagPattern.test(requested))
    throw new Problem(
      "Use a stable vX.Y.Z tag from agentjido/jido_kiln. Local archives and URLs are unsupported.",
      2,
    );
  const api = async <R>(suffix: string) =>
    parse<R>(await exec("gh", ["api", "--hostname", "github.com", "repos/" + repo + suffix]));
  const project = await api<{ id: number; full_name: string }>("");
  if (project.id !== 1512840237 || project.full_name !== repo)
    throw new Problem("Unexpected Jido Kiln repository identity.");
  const release = await api<Release>(
    requested ? "/releases/tags/" + requested : "/releases/latest",
  ).catch(() => {
    throw new Problem(
      "Cannot find a published stable release at https://github.com/agentjido/jido_kiln/releases. Check the tag and GitHub access.",
    );
  });
  const tag = release.tag_name;
  if (
    release.draft !== false ||
    release.prerelease !== false ||
    !release.published_at ||
    !Number.isSafeInteger(release.id) ||
    !tagPattern.test(tag) ||
    (requested && requested !== tag)
  )
    throw new Problem("Expected a published stable GitHub release for the requested tag.");
  const binary = asset(release, archive);
  const checksum = asset(release, sums);
  const ref = "/commits/refs/tags/" + tag;
  const { sha: revision } = await api<{ sha: string }>(ref);
  if (!/^[a-f0-9]{40}$/.test(revision)) throw new Problem("Cannot verify the release tag.");
  const dir = mkdtempSync(join(tmpdir(), "sprite-kiln-"));
  try {
    const path = join(dir, archive);
    await exec(
      "gh",
      [
        "release",
        "download",
        tag,
        "--repo",
        "github.com/" + repo,
        "--dir",
        dir,
        "--pattern",
        archive,
        "--pattern",
        sums,
      ],
      undefined,
      240000,
    );
    await verify(join(dir, sums), checksum);
    const hash = await verify(path, binary);
    if (readFileSync(join(dir, sums), "utf8") !== hash + "  " + archive + "\n")
      throw new Problem("The release checksum does not match the archive.");
    if ((await api<{ sha: string }>(ref)).sha !== revision)
      throw new Problem("The release tag moved during download.");
    for (const [file, value] of [
      ["KILN_REVISION", revision],
      ["KILN_VERSION", tag.slice(1)],
      ["KILN_ARCH", "x86_64"],
    ]) {
      if ((await exec("tar", ["-xOf", path, "./" + file])) !== value)
        throw new Problem("Release manifest mismatch for " + file + ".");
    }
    return await use({ path, hash, source: { tag, revision, id: release.id } });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
