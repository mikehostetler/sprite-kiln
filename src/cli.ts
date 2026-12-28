import { actions, ci } from "./ci.js";
import { Command, CommanderError } from "commander";
import * as prompts from "@clack/prompts";
import { withRelease, tagPattern } from "./release.js";
import { Problem, readState, Report, validate } from "./core.js";
import { Fly } from "./fly.js";
import { local, doctor, reference } from "./doctor.js";
import { install, plan } from "./install.js";
const args = process.argv.slice(2);
const json = args.includes("--json");
const report = new Report(json, args.includes("--verbose"));
const interactive =
  !!process.stdin.isTTY && !!process.stdout.isTTY && !json && !args.includes("--yes");
const options = (c: Command) =>
  c
    .option("--org <slug>", "Fly organization")
    .option("--controller <name>", "Controller Sprite")
    .option("--repo <owner/repo>", "Private GitHub repository with a main branch")
    .option("--json", "Emit JSON only")
    .option("--verbose", "Include durations");
const cli = new Command()
  .name("sprite-kiln")
  .description("Install and verify a private Jido Kiln Sprite.")
  .exitOverride();
cli.configureOutput({
  writeErr: (s) => {
    if (!json) process.stderr.write(s);
  },
});
options(cli.command("install", { isDefault: true }))
  .description("Install or resume a private controller")
  .option("--yes", "Approve the paid deployment without prompts")
  .option("--release <tag>", "Stable agentjido/jido_kiln tag (default latest or saved tag)")
  .option("--dry-run", "Inspect only")
  .option("--allow-github-label", "Allow access:github on the managed controller")
  .action((o) => main("install", o));
options(cli.command("doctor"))
  .description("Inspect versions, authentication and controller metadata")
  .option("--local", "Check local tools and accounts only")
  .option("--live", "Run read checks inside the Sprite. Can wake a paid Sprite.")
  .action((o) => main("doctor", o));

let controller: Awaited<ReturnType<typeof ci>> | undefined;
const control = cli.command("ci").description("Control the private fork test on kiln-controller");
const descriptions = {
  prepare: "Build the private runner base and stop it at a clean checkpoint",
  enable: "Watch for trusted GitHub runs for ten minutes (paid Sprites)",
  pipeline: "Run the private Elixir CI pipeline (paid Sprites)",
  run: "Enable one test, dispatch it and exit (paid Sprites)",
  status: "Read the controller state and the last result",
  disable: "Stop intake and let the current run finish",
};
for (const action of actions) {
  const sub = control.command(action);
  if (action === "pipeline") sub.option("--economy", "Use fewer forks for this run");
  sub
    .description(descriptions[action])
    .option("--json", "Emit JSON only")
    .action(async (opts) => {
      controller = await ci(action, readState(), undefined, !!opts.economy);
      const last = controller.last;
      const failed =
        action === "status" && controller.mode === "disabled" && last && last.outcome !== "success";
      const issue = controller.error || (failed ? "Last run failed at " + last.stage : "");
      report.add("ci", issue ? "fail" : "pass", controller.mode + (issue ? " — " + issue : ""));
      if (!json) console.log(JSON.stringify(controller, null, 2));
    });
}

function value<T>(v: T | symbol): T {
  if (typeof v === "symbol") throw new Problem("Cancelled.", 3);
  return v;
}
type Options = {
  local?: boolean;
  live?: boolean;
  org?: string;
  controller?: string;
  repo?: string;
  release?: string;
  dryRun?: boolean;
  yes?: boolean;
  allowGithubLabel?: boolean;
};
async function main(mode: "install" | "doctor", o: Options) {
  if (o.release !== undefined && !tagPattern.test(o.release))
    throw new Problem(
      "Use --release vX.Y.Z from agentjido/jido_kiln. Local archives and URLs are unsupported.",
      2,
    );
  if (o.live && o.local) throw new Problem("Choose either --local or --live.", 2);
  if (!json) console.log("\nSprite Kiln · " + mode + "\n");
  const { orgs, user } = await local(report);
  if (report.failed || !user || o.local) return;
  const previous = readState();
  if (mode === "doctor" && !previous)
    throw new Problem("No saved installation. Run sprite-kiln install.", 3);
  const ask = interactive && mode === "install";
  const org =
    o.org ??
    previous?.org ??
    (ask
      ? value<string>(
          await prompts.select({
            message: "Fly organization",
            options: orgs.map((value) => ({ value, label: value })),
          }),
        )
      : undefined);
  if (!org || !orgs.includes(org))
    throw new Problem("Select an accessible Fly organization with --org.", 2);
  const controller =
    o.controller ??
    previous?.controller ??
    (ask
      ? value<string>(
          await prompts.text({
            message: "Controller Sprite",
            initialValue: "kiln-controller",
          }),
        )
      : "kiln-controller");
  const repository =
    o.repo ??
    previous?.repository ??
    (ask
      ? value<string>(
          await prompts.text({
            message: "Private GitHub repository (owner/repo)",
            initialValue: user.login + "/sprite-kiln-test",
          }),
        )
      : "");
  const t = { org, controller, repository };
  validate(t);
  const fly = new Fly(t);
  if (mode === "doctor") {
    const s = previous!;
    if (s.controller !== controller || org !== s.org || repository !== s.repository || !s.id)
      throw new Problem(
        "Target differs from the saved installation or installation is incomplete.",
        3,
      );
    const expected = o.live ? await reference(report, repository, user.id) : undefined;
    await doctor(report, fly, s, !!o.live, expected);
    return;
  }
  const expected = await reference(report, repository, user.id);
  if (!expected) return;
  const confirm = async (message: string) => {
    if (ask) return value<boolean>(await prompts.confirm({ message, initialValue: false }));
    if (!o.yes)
      throw new Problem("Use --yes for unattended installation after reviewing --dry-run.", 2);
    return true;
  };
  const apply = async (state: ReturnType<typeof plan>, archive?: string) => {
    await install(
      report,
      fly,
      state,
      archive,
      expected,
      !!o.dryRun,
      !!o.allowGithubLabel,
      confirm,
      ask,
    );
  };
  // A legacy installation can be checked in place, never reinstalled from a local path.
  if (previous?.id && !previous.release && !o.release)
    return apply(plan(t, previous, previous.digest));
  return withRelease(o.release ?? previous?.release?.tag, async ({ path, hash, source }) => {
    const state = plan(t, previous, hash);
    if (
      previous?.release &&
      (previous.release.id !== source.id ||
        previous.release.tag !== source.tag ||
        previous.release.revision !== source.revision)
    )
      throw new Problem("Saved release identity changed. No changes made.");
    report.add("source", "pass", "agentjido/jido_kiln " + source.tag + " at " + source.revision);
    return apply({ ...state, release: source }, path);
  });
}
let code = 0;
try {
  await cli.parseAsync(args, { from: "user" });
  if (report.failed) code = 1;
} catch (e) {
  if (e instanceof CommanderError && e.exitCode === 0) process.exit(0);
  code = e instanceof Problem ? e.code : e instanceof CommanderError ? 2 : 1;
  report.add(
    "command",
    "fail",
    e instanceof Problem
      ? e.message
      : e instanceof CommanderError
        ? "Invalid arguments. See --help."
        : "Failed. Check local settings and CLI access.",
  );
}
if (json)
  console.log(
    JSON.stringify({ ok: code === 0, exitCode: code, checks: report.checks, controller }),
  );
process.exitCode = code;
