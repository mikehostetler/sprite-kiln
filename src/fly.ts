import {
  owned,
  parse,
  Problem,
  run,
  type Run,
  type Access,
  type Sprite,
  type State,
  type Target,
} from "./core.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
const script = (name: string) =>
  readFileSync(new URL("../scripts/" + name, import.meta.url), "utf8");
export type Service = {
  service: string;
  data?: { runtime?: { running?: boolean; circuit_open?: boolean } };
};
export class Fly {
  constructor(
    readonly t: Target,
    readonly exec: Run = run,
  ) {}
  invoke(args: string[], input?: string, timeout?: number) {
    return this.exec("fly", ["sprites", ...args, "-o", this.t.org], input, timeout);
  }
  async find() {
    const list = parse<{ sprites: Sprite[] }>(
      await this.invoke(["list", "--prefix", this.t.controller, "--json"]),
    );
    if (!list.sprites.some((x) => x.name === this.t.controller)) return;
    return this.info();
  }
  async info() {
    return parse<Sprite>(await this.invoke(["info", this.t.controller, "--json"]));
  }
  async ensure(s: State) {
    const info = await this.info();
    if (!owned(info, s))
      throw new Problem(
        "Sprite ID, owner labels or private access do not match. Refusing to change this Sprite.",
      );
    return info;
  }
  async create(s: State) {
    const result = parse<Sprite>(
      await this.invoke(
        [
          "create",
          s.controller,
          "--label",
          "app:sprite-kiln",
          "--label",
          "role:controller",
          "--label",
          s.marker,
          "--idle-timeout",
          "15m",
          "--skip-console",
          "--json",
        ],
        undefined,
        120000,
      ),
    );
    if (!owned(result, s))
      throw new Problem("Unexpected Sprite identity or access policy after creation. Check Fly.");
    return result;
  }
  remote(cmd: string[], input?: string, timeout = 45000) {
    return this.exec(
      "fly",
      [
        "sprites",
        "exec",
        "-o",
        this.t.org,
        "-s",
        this.t.controller,
        "--no-port-forward",
        ...(input ? ["--stdin"] : []),
        "--",
        ...cmd,
      ],
      input,
      timeout,
    );
  }
  async connector() {
    return parse<{
      match: string;
      connector?: { access_reason?: string; setup_url?: string };
      next_step?: string;
    }>(await this.invoke(["connectors", "find", "github", "-s", this.t.controller, "--json"]));
  }
  async github() {
    return parse<Access & { private: boolean; actions: boolean }>(
      await this.remote(["/usr/bin/python3", "-", this.t.repository], script("verify.py"), 60000),
    );
  }
  async services() {
    return parse<{ services: Record<string, unknown> }>(
      await this.invoke(["services", "list", this.t.controller, "--json"]),
    ).services;
  }
  async status() {
    return parse<Service>(
      await this.invoke(["services", "status", this.t.controller, "kiln", "--json"]),
    );
  }
  async install(s: State, archive: string) {
    await this.ensure(s);
    const path = "/home/sprite/" + s.marker.slice(5) + ".tar.gz";
    await this.invoke(
      ["file", "push", "-s", s.controller, "--json", resolve(archive), path],
      undefined,
      240000,
    );
    const info = await this.ensure(s);
    const host = info.url?.match(/^https:\/\/([a-z0-9-]+\.sprites\.app)\/?$/)?.[1] ?? "";
    try {
      await this.remote(
        ["/bin/bash", "-s", "--", path, s.digest, s.marker, host],
        script("activate.sh"),
        180000,
      );
    } catch {
      throw new Problem(
        "Release activation failed. Check the remote file permissions, SHA-256, Linux architecture and migration logs. Resume with the same --release.",
      );
    }
  }
  async register(s: State) {
    await this.ensure(s);
    await this.exec("fly", [
      "sprites",
      "services",
      "register",
      "-o",
      s.org,
      s.controller,
      "kiln",
      "--restart",
      "always",
      "--env",
      "SHELL=/bin/bash",
      "--cwd",
      "/home/sprite/kiln",
      "--json",
      "--",
      "/home/sprite/kiln/start",
    ]);
  }
}
