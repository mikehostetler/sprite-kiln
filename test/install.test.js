import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Fly } from "../dist/fly.js";
import { install, plan } from "../dist/install.js";
import { local, doctor, running } from "../dist/doctor.js";
import { Report, digest, readState } from "../dist/core.js";
const t = {
  org: "personal",
  controller: "kiln-controller-dev",
  repository: "owner/repo",
};
const hash = "a".repeat(64);
const expected = { user: 42, repo: 100, sha: "a".repeat(40) };
const info = (s) => ({
  organization: t.org,
  name: t.controller,
  id: "abc",
  labels: ["app:sprite-kiln", "role:controller", s.marker],
  status: "running",
  url_settings: { auth: "sprite" },
});
const report = () => new Report(true);
const ok = async () => true;
const service = { service: "kiln", data: { runtime: { running: true } } };
function harness(s) {
  let created = false,
    registered = false;
  const writes = [];
  const fly = new Fly(t, async (bin, args) => {
    const sub = args[1];
    if (sub === "list") return JSON.stringify({ sprites: created ? [info(s)] : [] });
    if (sub === "info") return JSON.stringify(info(s));
    if (sub === "create") {
      writes.push("create");
      created = true;
      return JSON.stringify(info(s));
    }
    if (sub === "services" && args[2] === "list")
      return JSON.stringify({
        services: registered ? { kiln: {} } : { http: {} },
      });
    if (sub === "services" && args[2] === "register") {
      writes.push("register");
      registered = true;
      return "{}";
    }
    if (sub === "services" && args[2] === "status") return JSON.stringify(service);
    if (sub === "file") {
      writes.push("upload");
      return "{}";
    }
    if (sub === "connectors") return '{"match":"connected"}';
    if (sub === "exec") {
      if (args.includes("/usr/bin/python3"))
        return JSON.stringify({ ...expected, actions: true, private: true });
      if (args.includes("/bin/bash")) {
        if (args.includes(hash) && args.includes("/home/sprite/" + s.marker.slice(5) + ".tar.gz")) {
          writes.push("activate");
          return "";
        }
        return JSON.stringify({
          repo: "Jidoka.Repo.Sqlite",
          target: "desktop",
          sqlite: "3.49",
          release: "0.1.0",
          definitions: 3,
        });
      }
      return "ok";
    }
    throw Error("Unexpected command " + args.slice(0, 3).join(" "));
  });
  return { fly, writes };
}
function config() {
  process.env.SPRITE_KILN_CONFIG = join(mkdtempSync(join(tmpdir(), "kiln-tests-")), "config.json");
}
test("install from scratch, verify independently and rerun without changing remote state", async () => {
  config();
  const state = plan(t, undefined, hash),
    { fly, writes } = harness(state),
    r = report();
  await install(r, fly, state, "archive", expected, false, false, ok, false);
  assert.equal(r.failed, false);
  assert.deepEqual(writes, ["create", "upload", "activate", "register"]);
  assert.equal(readState().id, "abc");
  await doctor(r, fly, readState(), true, expected);
  await install(r, fly, readState(), undefined, expected, false, false, ok, false);
  assert.equal(r.failed, false);
  assert.deepEqual(writes, ["create", "upload", "activate", "register"]);
  assert.equal(r.checks.filter((c) => c.id === "github.access").length, 3);
});
test("dry run and cancellation do not change local or remote state", async () => {
  config();
  const state = plan(t, undefined, hash),
    { fly, writes } = harness(state);
  await install(report(), fly, state, "file", expected, true, false, ok, false);
  await assert.rejects(
    install(report(), fly, state, "file", expected, false, false, async () => false, false),
    /Cancelled/,
  );
  assert.equal(existsSync(process.env.SPRITE_KILN_CONFIG), false);
  assert.deepEqual(writes, []);
});
test("interruption before service registration resumes the same managed Sprite", async () => {
  config();
  const state = plan(t, undefined, hash),
    { fly, writes } = harness(state);
  const register = fly.register.bind(fly);
  fly.register = async () => {
    throw Error("interrupted");
  };
  await assert.rejects(
    install(report(), fly, state, "file", expected, false, false, ok, false),
    /interrupted/,
  );
  fly.register = register;
  const r = report();
  await install(r, fly, readState(), "file", expected, false, false, ok, false);
  assert.equal(r.failed, false);
  assert.equal(writes.filter((x) => x === "create").length, 1);
  assert.equal(writes.filter((x) => x === "register").length, 1);
});
test("passive doctor never wakes a sleeping controller", async () => {
  const s = plan(t, undefined, hash),
    r = report();
  const fly = new Fly(t, async (bin, args) => {
    assert.equal(args[1], "info");
    return JSON.stringify({ ...info(s), status: "stopped" });
  });
  await doctor(r, fly, s, false);
  assert.equal(r.failed, false);
  assert.equal(r.checks.at(-1).status, "skip");
});
test("reject changed releases and corrupted archives", () => {
  config();
  const file = process.env.SPRITE_KILN_CONFIG + ".tgz";
  writeFileSync(file, "corrupt");
  writeFileSync(file + ".sha256", hash);
  assert.throws(() => digest(file), /matching/);
  assert.throws(() => plan(t, plan(t, undefined, hash), "b".repeat(64)), /upgrade/);
});
test("a missing tool is reported with a recovery step", async () => {
  const r = report();
  await local(r, async () => {
    throw Error("missing");
  });
  assert.equal(r.failed, true);
  assert.ok(r.checks.find((x) => x.id === "fly").remediation.includes("fly"));
});
test("running means the actual Fly process is running", () => {
  assert.equal(running(service), true);
  assert.equal(
    running({
      service: "kiln",
      data: { desired_state: "running", runtime: { running: false } },
    }),
    false,
  );
});
test("a restricted connector does not pass as live GitHub access", async () => {
  const s = plan(t, undefined, hash),
    r = report();
  const { fly } = harness(s);
  fly.connector = async () => ({ match: "restricted" });
  await doctor(r, fly, s, true, expected);
  assert.equal(r.failed, true);
  assert.equal(r.checks.find((c) => c.id === "github.connector").status, "fail");
  assert.ok(!r.checks.some((c) => c.id === "github.access"));
});
test("a cold controller must finish starting before doctor checks the application", async () => {
  const s = plan(t, undefined, hash),
    r = report();
  const { fly } = harness(s);
  fly.ensure = async () => ({ ...info(s), status: "cold" });
  let calls = 0;
  fly.status = async () =>
    ++calls === 1 ? { service: "kiln", data: { runtime: { running: false } } } : service;
  await doctor(r, fly, s, true, expected);
  assert.equal(r.failed, false);
  assert.equal(calls, 2);
});
test("unsupported Node 22 minor release fails preflight", async () => {
  const r = report();
  await local(r, async (bin) => (bin === "node" ? "v22.13.0" : ""));
  assert.equal(r.checks[0].status, "fail");
});
