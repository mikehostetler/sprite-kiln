import { randomBytes } from "node:crypto";
import { parse, Problem, run, type Run, type State } from "./core.js";
import { Fly } from "./fly.js";

export const actions = ["prepare", "enable", "run", "pipeline", "status", "disable"] as const;
export type Action = (typeof actions)[number];
const fixture = "mikehostetler/sprite-kiln-test";
type Status = {
  base?: { name: string; id: string; status: string; checkpoint: string };
  mode: "preparing" | "disabled" | "watching" | "running" | "cleaning" | "cleanup_required";
  prefix?: string;
  filter?: string;
  until?: number;
  error?: string;
  run?: Record<string, unknown>;
  last?: Record<string, unknown>;
};

async function rpc(fly: Fly, call: string, grant?: string, file?: string) {
  // The release RPC runs in the live service. Keep tokens out of argv and logs.
  const script = [
    "set -eu",
    "umask 077",
    "cd /home/sprite/kiln",
    'test "$(cat owner)" = "$1"',
    'test "$(readlink current)" = "releases/$2"',
    ". config/runtime.env",
    ...(file
      ? ["set -C", "test ! -e " + file, "trap 'unlink " + file + "' EXIT", "cat >" + file]
      : []),
    "current/bin/jido_kiln rpc 'Jido.Kiln.CI.ForkController." +
      call +
      " |> Jason.encode!() |> IO.puts()'",
  ].join("\n");
  const state = fly.t as State;
  return parse<Status>(
    await fly.remote(["bash", "-c", script, "--", state.marker, state.digest], grant),
  );
}

export async function ci(action: Action, state?: State, exec: Run = run, economy = false) {
  if (
    !state?.id ||
    !/^[a-f0-9-]{36}$/.test(state.id) ||
    state.controller !== "kiln-controller" ||
    state.repository !== fixture ||
    !/^[a-zA-Z0-9_-]{1,63}$/.test(state.org)
  )
    throw new Problem("Select the managed kiln-controller and private fixture.");
  const fly = new Fly(state, exec);
  await fly.ensure(state);
  if (action === "disable") return rpc(fly, "disable()");
  const current = await rpc(fly, "status()");
  if (action === "status") return current;
  if (current.mode !== "disabled") throw new Problem("Controller is busy. Check ci status.");
  const prefix = "sprite-kiln-test-";
  if (current.base) {
    const base = new Fly({ ...state, controller: prefix + "base" }, exec);
    const info = await base.info();
    if (
      info.id !== current.base.id ||
      info.name !== current.base.name ||
      info.organization !== state.org ||
      info.url_settings.auth !== "sprite" ||
      info.labels?.length ||
      info.connectors?.some((c) => c.allowed) ||
      !["warm", "sleeping", "stopped", "suspended", "cold"].includes(info.status)
    ) {
      throw new Problem("Check the saved base ID, stopped state and private access.");
    }
    if (action === "prepare") return current;
  } else if (action !== "prepare")
    throw new Problem("Run ci prepare and wait for the base to sleep.");
  const access = await fly.github();
  if (
    !access.private ||
    !access.actions ||
    access.user !== 84222 ||
    access.repo !== 1515305646 ||
    access.sha !== "8016a1823cee44b15d35a589c68bf8045a36a258"
  )
    throw new Problem("Check the connector, private test repository and pinned commit.");
  const lease = prefix + randomBytes(5).toString("hex");
  const trial = action === "run" || action === "pipeline" ? randomBytes(6).toString("hex") : null;
  const grant = (
    await exec("fly", [
      "tokens",
      "create",
      "sprites",
      "--org",
      state.org,
      "--name",
      lease,
      "--name-prefix",
      prefix,
      "--expiry",
      "35m",
    ])
  ).trim();
  if (!/^fm2_\S+$/.test(grant)) throw new Problem("Fly did not return a scoped Sprite token.");
  await fly.ensure(state);
  const path = "/home/sprite/kiln/config/" + lease + "-grant";
  const call =
    'enable("' +
    state.org +
    '","' +
    state.id +
    '","' +
    prefix +
    '",' +
    (action === "prepare" ? ":prepare" : trial ? '"' + trial + '"' : "nil") +
    ',File.read!("' +
    path +
    '"))';
  const status = await rpc(fly, call, grant, path);
  if (status.mode !== (action === "prepare" ? "preparing" : "watching") || status.prefix !== prefix)
    throw new Problem("The controller did not accept the grant. Check ci status.");
  if (trial) {
    await exec("gh", [
      "workflow",
      "run",
      action === "pipeline" ? "ci.yml" : "fork.yml",
      "-R",
      fixture,
      "--ref",
      "main",
      "-f",
      "trial=" + trial,
      ...(action === "pipeline" ? ["-f", "profile=" + (economy ? "economy" : "repo")] : []),
    ]);
  }
  return status;
}
