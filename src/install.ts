import { randomUUID } from "node:crypto";

import {
  Problem,
  Report,
  type State,
  type Target,
  type Access,
  save,
  owned,
  settingsPath,
} from "./core.js";
import { Fly } from "./fly.js";
import { doctor, waitReady } from "./doctor.js";

export function plan(t: Target, prior: State | undefined, hash: string) {
  if (prior) {
    if (
      prior.controller !== t.controller ||
      prior.org !== t.org ||
      prior.repository !== t.repository
    )
      throw new Problem(
        "These settings belong to another target. Use a separate SPRITE_KILN_CONFIG path.",
        2,
      );
    if (prior.digest !== hash)
      throw new Problem("Changing the release requires an upgrade. No changes made.", 2);
    return prior;
  }
  return {
    ...t,
    marker: "kiln:" + randomUUID(),
    digest: hash,
    schemaVersion: 1 as const,
  };
}

type Confirm = (question: string) => Promise<boolean>;
export async function install(
  r: Report,
  fly: Fly,
  s: State,
  archive: string | undefined,
  expected: Access,
  dryRun: boolean,
  allowGithub: boolean,
  confirm: Confirm,
  interactive: boolean,
) {
  const existing = await fly.find();
  if (existing && !owned(existing, s))
    throw new Problem("A different or public Sprite has this name. Choose another name.");
  if (!existing && s.id)
    throw new Problem(
      "Saved Sprite ID not found. Check the Fly organization. No replacement created.",
    );
  if (!archive && !s.id) throw new Problem("Select a published Jido Kiln release.", 2);
  r.add(
    "plan",
    "pass",
    (existing ? "Resume " : "Create ") +
      s.org +
      "/" +
      s.controller +
      " · private · " +
      s.repository +
      " · " +
      s.digest.slice(0, 12),
  );
  if (dryRun) {
    r.add(
      "dry-run",
      "skip",
      "Would install the release, migrate SQLite, start Kiln and verify GitHub. No changes made.",
    );
    return;
  }
  if (!(await confirm("Continue with paid Fly resources and live checks?")))
    throw new Problem("Cancelled before deployment.", 3);
  save(s);
  const info = existing ?? (await fly.create(s));
  s.id = info.id;
  save(s);
  r.add("sprite", "pass", s.controller + " · " + info.id);
  const services = await fly.services();
  if (!services || Array.isArray(services) || typeof services !== "object")
    throw new Problem("Unexpected service list.");
  if (!Object.hasOwn(services, "kiln")) {
    if (!archive) throw new Problem("Resume with --release and the original published tag.", 2);
    await fly.install(s, archive);
    r.add("release", "pass", "Verified archive and migrated the shared Jidoka database.");
    await fly.register(s);
    r.add("register", "pass", "Registered the private kiln service.");
  } else {
    r.add("release", "skip", "Preserved the registered service and database.");
  }
  await waitReady(fly, info.status !== "running");
  let connector = await fly.connector();
  if (
    connector.match === "restricted" &&
    connector.connector?.access_reason === "sprite is missing required labels: access:github"
  ) {
    if (
      allowGithub ||
      (interactive &&
        (await confirm(
          "Grant this controller access to the existing GitHub connector through access:github?",
        )))
    ) {
      await fly.ensure(s);
      await fly.invoke(["labels", "add", "access:github", s.controller, "--yes", "--json"]);
      connector = await fly.connector();
    }
  }
  if (connector.match === "available" && interactive) {
    const url = connector.connector?.setup_url;
    if (url && /^https:\/\/(?:[a-z0-9-]+\.)*(?:fly\.io|sprites\.dev)\//i.test(url))
      console.error("Open this Fly authorization page locally:", url);
    if (await confirm("After you authorize GitHub in Fly, check again?"))
      connector = await fly.connector();
  }
  if (connector.match !== "connected")
    throw new Problem(
      "GitHub connector " +
        connector.match +
        ". Review the Fly connector policy and resume. Use --allow-github-label only for an approved access:github label.",
      3,
    );
  await doctor(r, fly, s, true, expected);
  if (!r.failed) r.add("install", "pass", "Verified. Settings saved to " + settingsPath());
}
