import { execa, ExecaError } from "execa";
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { randomUUID, createHash } from "node:crypto";

export type Target = { org: string; controller: string; repository: string };
export type State = Target & {
  id?: string;
  marker: string;
  digest: string;
  schemaVersion: 1;
};
export type Sprite = {
  id: string;
  name: string;
  organization: string;
  status: string;
  url?: string;
  labels: string[];
  url_settings: { auth: string };
  connectors?: { provider: string; allowed: boolean }[];
};
export type Access = { user: number; repo: number; sha: string };
export type Check = {
  id: string;
  status: "pass" | "warn" | "fail" | "skip";
  message: string;
  durationMs: number;
  remediation?: string;
};
export class Problem extends Error {
  constructor(
    message: string,
    public code = 1,
  ) {
    super(message);
  }
}
export function validate(t: Target) {
  const slug = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/;
  if (
    ![t.org, t.controller, t.repository].every((v) => typeof v === "string") ||
    !slug.test(t.org) ||
    !slug.test(t.controller) ||
    !/^[-\w]+\/[\w-][.\w-]*$/.test(t.repository)
  )
    throw new Problem("Specify a valid organization, Sprite name and owner/repository.", 2);
}

export function owned(s: Sprite, c: State) {
  return (
    !!s.id &&
    s.name === c.controller &&
    s.organization === c.org &&
    (!c.id || s.id === c.id) &&
    s.url_settings?.auth === "sprite" &&
    ["app:sprite-kiln", "role:controller", c.marker].every((l) => s.labels?.includes(l))
  );
}

export function compareAccess(
  local: Access,
  remote: Access & { private: boolean; actions: boolean },
) {
  return (
    Number.isSafeInteger(local.user) &&
    Number.isSafeInteger(local.repo) &&
    /^[a-f0-9]{40}$/.test(local.sha) &&
    local.user === remote.user &&
    local.repo === remote.repo &&
    local.sha === remote.sha &&
    remote.private === true &&
    remote.actions === true
  );
}
export function settingsPath() {
  return (
    process.env.SPRITE_KILN_CONFIG ||
    join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "sprite-kiln", "config.json")
  );
}
export function readState(): State | undefined {
  const path = settingsPath();
  if (!existsSync(path)) return;
  try {
    const s = JSON.parse(readFileSync(path, "utf8"));
    validate(s);
    if (
      s.schemaVersion !== 1 ||
      !/^kiln:[a-f0-9-]{36}$/.test(s.marker) ||
      !/^([a-f0-9]{64})$/.test(s.digest) ||
      ("id" in s && (typeof s.id !== "string" || !s.id))
    )
      throw Error();
    return s;
  } catch {
    throw new Problem("Invalid installer settings. Inspect " + path, 2);
  }
}
export function save(s: State) {
  const path = settingsPath();
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = path + "." + randomUUID();
  writeFileSync(temp, JSON.stringify(s, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  renameSync(temp, path);
}
export function digest(path: string) {
  try {
    const sum = readFileSync(path + ".sha256", "utf8")
      .trim()
      .split(/\s+/)[0];
    if (
      !/^[a-f0-9]{64}$/.test(sum) ||
      createHash("sha256").update(readFileSync(path)).digest("hex") !== sum
    )
      throw Error();
    return sum;
  } catch {
    throw new Problem("Provide a trusted Linux archive and matching <archive>.sha256 file.", 2);
  }
}
export const run = async (bin: string, args: string[], input?: string, timeout = 30000) => {
  try {
    const result = await execa(bin, args, {
      input,
      timeout,
      env: {
        FLY_NO_PROMPT: "1",
        UPGRADE_CHECK: "false",
        GH_PROMPT_DISABLED: "1",
      },
      maxBuffer: 4 * 1024 * 1024,
    });
    return result.stdout;
  } catch (error) {
    const e = error instanceof ExecaError ? error : undefined;
    // Do not expose arbitrary command output, environment or connector URLs.
    const why =
      e?.code === "ENOENT"
        ? "missing command"
        : e?.timedOut
          ? "timeout"
          : "exit " + (e?.exitCode ?? "error");
    const name =
      bin === "fly" && args[0] === "sprites"
        ? args
            .slice(0, ["services", "file", "connectors", "labels"].includes(args[1]) ? 3 : 2)
            .join(" ")
        : args[0];
    throw new Problem(bin + " " + name + " failed (" + why + ").");
  }
};
export type Run = typeof run;
export function parse<T>(text: string): T {
  try {
    return JSON.parse(text);
  } catch {
    throw new Problem("Unexpected CLI output. Check the installed CLI version.");
  }
}
export class Report {
  checks: Check[] = [];
  constructor(
    public json = false,
    public verbose = false,
  ) {}
  add(
    id: string,
    status: Check["status"],
    message: string,
    start = Date.now(),
    remediation?: string,
  ) {
    const c = {
      id,
      status,
      message,
      durationMs: Date.now() - start,
      remediation,
    };
    this.checks.push(c);
    if (!this.json)
      console.log(
        [
          { pass: "✓", warn: "!", fail: "✗", skip: "○" }[status],
          id,
          message,
          this.verbose ? "(" + c.durationMs + " ms)" : "",
          remediation,
        ]
          .filter(Boolean)
          .join(" "),
      );
  }
  async check<T>(
    id: string,
    test: () => Promise<T>,
    describe: (v: T) => string,
    fix: string,
    optional = false,
  ) {
    const start = Date.now();
    try {
      const v = await test();
      this.add(id, "pass", describe(v), start);
      return v;
    } catch (e) {
      this.add(
        id,
        optional ? "warn" : "fail",
        e instanceof Problem ? e.message : "Check failed.",
        start,
        fix,
      );
    }
  }
  get failed() {
    return this.checks.some((c) => c.status === "fail");
  }
}
