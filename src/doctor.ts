import {
  Report,
  Problem,
  type Access,
  type State,
  compareAccess,
  parse,
  run,
  type Run,
} from "./core.js";
import { setTimeout as pause } from "node:timers/promises";
import { Fly, type Service } from "./fly.js";
import { readFileSync } from "node:fs";

export async function local(r: Report, exec: Run = run) {
  const checks = [
    ["node", ["--version"]],
    ["npm", ["--version"]],
    ["fly", ["version"]],
    ["sprite", ["--version"]],
    ["gh", ["--version"]],
  ] as const;
  for (const [name, args] of checks) {
    await r.check(
      name,
      async () => {
        const value = await exec(name, [...args]);
        const version = value.match(/\d+\.\d+\.\d+|\d{4}-\d{2}-\d{2}/)?.[0];
        const [major, minor] = (version ?? "").split(".").map(Number);
        if (
          !version ||
          (name === "node" &&
            (!Number.isInteger(minor) || major < 22 || (major === 22 && minor < 14)))
        )
          throw new Problem("Unsupported version.");
        return version;
      },
      (v) => v,
      "Install or update " + name + ".",
      name === "sprite",
    );
  }
  if (!r.checks.some((c) => c.id === "fly" && c.status === "fail")) {
    await r.check(
      "fly.commands",
      async () => {
        const commands = [
          "create",
          "list",
          "info",
          "file push",
          "exec",
          "services register",
          "services list",
          "services status",
          "connectors find",
          "labels add",
          "stop",
          "start",
        ];
        for (const name of commands) {
          const help = await exec("fly", ["sprites", ...name.split(" "), "--help"]);
          if (
            !help.includes("fly sprites " + name) ||
            !help.includes(name === "exec" ? "--no-port-forward" : "--json")
          )
            throw new Problem("Missing fly sprites " + name + " support.");
        }
        return commands.length;
      },
      (n) => n + " commands supported",
      "Update the Fly CLI.",
    );
  }
  const orgs = await r.check(
    "fly.auth",
    async () => {
      await exec("fly", ["auth", "whoami"]);
      const orgs = Object.keys(parse<object>(await exec("fly", ["orgs", "list", "--json"])));
      if (!orgs.length) throw new Problem("No Fly organizations available.");
      return orgs;
    },
    () => "Authenticated",
    "Run fly auth login.",
  );
  const user = await r.check(
    "gh.auth",
    async () => {
      const user = parse<{ id: number; login: string }>(
        await exec("gh", ["api", "user", "--hostname", "github.com"]),
      );
      if (!user.login || !Number.isSafeInteger(user.id))
        throw new Problem("Missing GitHub identity.");
      return user;
    },
    (u) => u.login,
    "Run gh auth login.",
  );
  return { orgs: orgs ?? [], user };
}

export async function reference(r: Report, repository: string, user: number, exec: Run = run) {
  return r.check(
    "gh.repository",
    async () => {
      const get = async <T>(url: string) =>
        parse<T>(await exec("gh", ["api", "--hostname", "github.com", url]));
      const project = await get<{
        private: boolean;
        full_name: string;
        id: number;
      }>("repos/" + repository);
      if (
        !project.private ||
        project.full_name?.toLowerCase() !== repository.toLowerCase() ||
        !Number.isSafeInteger(project.id)
      )
        throw new Problem("Expected a private repository.");
      const sha = (await get<{ commit: { sha: string } }>("repos/" + repository + "/branches/main"))
        .commit.sha;
      if (!/^[a-f0-9]{40}$/.test(sha)) throw new Problem("Unexpected commit.");
      return { user, repo: project.id, sha };
    },
    (v) => repository + " @ " + v.sha.slice(0, 12),
    "Check repository access and the main branch.",
  );
}

export async function doctor(r: Report, fly: Fly, s: State, live: boolean, expected?: Access) {
  const info = await r.check(
    "controller",
    () => fly.ensure(s),
    (i) => i.name + " · private · " + i.status,
    "Verify the organization, Sprite ID and labels.",
  );
  if (!info) return;
  if (!live) {
    const allowed = info.connectors?.some((c) => c.provider === "github" && c.allowed);
    r.add(
      "github.policy",
      allowed ? "pass" : "warn",
      allowed ? "Allowed by Fly" : "Check the connector policy.",
    );
    if (info.status !== "running") {
      r.add("service", "skip", "Controller is asleep. Use doctor --live to wake it.");
      return;
    }
  }

  await r.check(
    "service",
    async () => {
      if (live) return waitReady(fly, info.status !== "running");
      const service = await fly.status();
      if (!running(service)) throw new Problem("Kiln service is not running.");
      return true;
    },
    () => "kiln running",
    "Inspect fly sprites services logs for kiln.",
  );
  if (!live) {
    r.add("application", "skip", "Use doctor --live for SQLite and GitHub checks.");
    return;
  }
  await r.check(
    "application",
    async () => {
      const out = await fly.remote(
        ["/bin/bash", "-s", "--", s.marker, s.digest],
        readFileSync(new URL("../scripts/live.sh", import.meta.url), "utf8"),
      );
      const data = parse<{
        repo: string;
        target: string;
        release: string;
        sqlite: string;
        definitions: number;
      }>(out.trim().split("\n").at(-1)!);
      if (
        data.repo !== "Jidoka.Repo.Sqlite" ||
        data.target !== "desktop" ||
        !data.sqlite ||
        !data.release ||
        !(data.definitions > 0)
      )
        throw new Problem("Unexpected release or storage target.");
      return data;
    },
    (d) =>
      "Jido Kiln " +
      d.release +
      " · /status and / OK · " +
      d.repo +
      " · SQLite " +
      d.sqlite +
      " · schema current · " +
      d.definitions +
      " agent revisions",
    "Inspect service logs, the persistent data directory and migrations.",
  );
  const connection = await r.check(
    "github.connector",
    async () => {
      const c = await fly.connector();
      if (c.match !== "connected") throw new Problem("GitHub connector " + c.match + ".");
      return c;
    },
    () => "Connected",
    "Check Fly connector authorization and labels.",
  );
  if (connection && expected)
    await r.check(
      "github.access",
      async () => {
        const result = await fly.github();
        if (!compareAccess(expected, result))
          throw new Problem("GitHub results differ from local gh.");
        return result;
      },
      (v) => "Identity, private repository, main @ " + v.sha.slice(0, 12) + " and Actions verified",
      "Check the connector account and repository permissions. Retry if main changed.",
    );
}

export function running(service: Service) {
  return service.service === "kiln" && service.data?.runtime?.running === true;
}

export async function waitReady(fly: Fly, wake: boolean) {
  if (wake) await fly.remote(["/bin/true"]);
  const deadline = Date.now() + 60000;
  do {
    const service = await fly.status();
    if (service.data?.runtime?.circuit_open) break;
    if (running(service)) {
      try {
        if (
          (
            await fly.remote([
              "curl",
              "--silent",
              "--fail",
              "--max-time",
              "3",
              "http://127.0.0.1:8080/status",
            ])
          ).trim() === "ok"
        )
          return true;
      } catch {
        /* The process can start before Phoenix is ready. */
      }
    }
    await pause(1000);
  } while (Date.now() < deadline);
  throw new Problem("Kiln did not become ready. Check the service logs and persistent storage.");
}
