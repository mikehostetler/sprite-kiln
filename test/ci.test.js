import { test } from "node:test";
import assert from "node:assert/strict";
import { ci } from "../dist/ci.js";
const state = {
  id: "a".repeat(36),
  org: "test",
  controller: "kiln-controller",
  repository: "mikehostetler/sprite-kiln-test",
  marker: "kiln:test",
  digest: "a".repeat(64),
};
const token = "fm2_test_only";
function harness({
  mode = "disabled",
  privateRepo = true,
  prepared = true,
  baseId = "base-id",
} = {}) {
  const calls = [];
  let prefix;
  async function exec(bin, args, input) {
    calls.push([bin, ...args]);
    const command = args.join(" ");
    assert.ok(!command.includes(token));
    if (bin === "gh") return "";
    if (args[0] === "tokens") {
      prefix = args[args.indexOf("--name-prefix") + 1];
      assert.equal(prefix, "sprite-kiln-test-");
      assert.equal(args[args.indexOf("--expiry") + 1], "35m");
      return token;
    }
    if (args[1] === "info" && args[2] === "sprite-kiln-test-base")
      return JSON.stringify({
        id: baseId,
        name: args[2],
        organization: state.org,
        status: "warm",
        url_settings: { auth: "sprite" },
      });
    if (args[1] === "info")
      return JSON.stringify({
        id: state.id,
        organization: state.org,
        name: state.controller,
        labels: [state.marker, "app:sprite-kiln", "role:controller"],
        url_settings: { auth: "sprite" },
      });
    assert.equal(args[1], "exec");
    assert.equal(args[args.indexOf("-s") + 1], state.controller);
    if (command.includes("python3"))
      return JSON.stringify({
        private: privateRepo,
        actions: true,
        user: 84222,
        repo: 1515305646,
        sha: "8016a1823cee44b15d35a589c68bf8045a36a258",
      });
    if (command.includes("ForkController.enable(")) {
      assert.equal(input, token);
      assert.ok(command.includes(prefix));
      const filter = command.match(/"([0-9a-f]{12})",File/)?.[1] ?? null;
      return JSON.stringify({
        mode: command.includes(":prepare") ? "preparing" : "watching",
        prefix,
        filter,
      });
    }
    assert.match(command, /ForkController\.(status|disable)\(\)/);
    return JSON.stringify({
      mode,
      base: prepared
        ? { id: "base-id", name: "sprite-kiln-test-base", status: "warm", checkpoint: "v1" }
        : null,
    });
  }
  return { exec, calls };
}
test("enable grants only the dedicated fixture prefix and leaves dispatch to GitHub", async () => {
  const { exec, calls } = harness();
  const result = await ci("enable", state, exec);
  assert.equal(result.filter, null);
  assert.equal(result.mode, "watching");
  assert.ok(!JSON.stringify(result).includes(token));
  assert.ok(calls.every(([bin]) => bin === "fly"));
});
test("run exits after the single matching dispatch", async () => {
  const { exec, calls } = harness();
  const result = await ci("run", state, exec);
  assert.match(result.filter, /^[a-f0-9]{12}$/);
  assert.deepEqual(calls.at(-1), [
    "gh",
    "workflow",
    "run",
    "fork.yml",
    "-R",
    state.repository,
    "--ref",
    "main",
    "-f",
    "trial=" + result.filter,
  ]);
});
test("status and disable need no new grant or GitHub access", async () => {
  for (const action of ["status", "disable"]) {
    const { exec, calls } = harness();
    await ci(action, state, exec);
    assert.deepEqual(
      calls.map((a) => a.slice(0, 3)),
      [
        ["fly", "sprites", "info"],
        ["fly", "sprites", "exec"],
      ],
    );
  }
});
test("refuse a busy controller, wrong target or public repo before minting a token", async () => {
  for (const options of [{ mode: "watching" }, { privateRepo: false }, { wrong: true }]) {
    const { exec, calls } = harness(options);
    await assert.rejects(
      ci("run", options.wrong ? { ...state, controller: "other" } : state, exec),
    );
    assert.ok(calls.every(([bin, first]) => bin === "fly" && first === "sprites"));
  }
});

test("prepare creates a missing base once and never dispatches a GitHub job", async () => {
  const fresh = harness({ prepared: false });
  assert.equal((await ci("prepare", state, fresh.exec)).mode, "preparing");
  assert.ok(fresh.calls.every(([bin]) => bin === "fly"));
  const ready = harness();
  assert.equal((await ci("prepare", state, ready.exec)).base.id, "base-id");
  assert.ok(ready.calls.every((call) => call[1] === "sprites"));
});
test("run requires a known sleeping base before granting access", async () => {
  for (const options of [{ prepared: false }, { baseId: "changed" }]) {
    const { calls, exec } = harness(options);
    await assert.rejects(ci("run", state, exec));
    assert.ok(calls.every((call) => call[1] === "sprites"));
  }
});
test("pipeline uses the repo goal unless economy is requested", async () => {
  for (const economy of [false, true]) {
    const { exec, calls } = harness();
    const result = await ci("pipeline", state, exec, economy);
    assert.deepEqual(calls.at(-1), [
      "gh",
      "workflow",
      "run",
      "ci.yml",
      "-R",
      state.repository,
      "--ref",
      "main",
      "-f",
      "trial=" + result.filter,
      "-f",
      "profile=" + (economy ? "economy" : "repo"),
    ]);
  }
});
