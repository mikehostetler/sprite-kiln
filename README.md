# Sprite Kiln

Install Jido Kiln on a private Fly Sprite. Check the installation and verify that the controller can read a private GitHub repository.

The Elixir service on `kiln-controller` watches GitHub Actions, creates one Sprite fork per job, and removes the test resources. The CLI starts a watch or requests one run. You can close it after dispatch. Intake is off by default. This package is private and unpublished. Use a local npm archive.

## Try it

You need Node.js 22.14 or later, npm, the Fly CLI, and the GitHub CLI. The installer checks the standalone Sprite CLI when present. Use a Fly account with permission to create a durable Sprite and a GitHub account with access to a private repository that has a `main` branch.

```sh
npm ci
npm test
npm pack
npx --package=./sprite-kiln-0.0.1.tgz sprite-kiln doctor --local
```

Use `fly auth login` or `gh auth login` if a check fails. The installer uses the selected Fly organization. It never copies your local login credentials to a Sprite.

Obtain a trusted Linux release and its adjacent checksum file, such as `kiln.tar.gz` and `kiln.tar.gz.sha256`. The release must include the desktop storage configuration described below. Keep the archive private. It contains a release cookie. A checksum detects transfer errors. Verify the source of the archive independently.

Start the interactive installer from the project root.

```sh
npx --package=./sprite-kiln-0.0.1.tgz sprite-kiln install --release ./work/kiln.tar.gz
```

Choose an organization, a Sprite name, and a private repository. The default Sprite name is `kiln-controller`. Check the plan before you approve the deployment. Fly can charge for compute and storage.

To preview the test installation without making changes, run the following command.

```sh
npm start -- install --org eboss --controller kiln-controller \
  --repo mikehostetler/sprite-kiln-test --release ./work/kiln.tar.gz --dry-run
```

For unattended installation, replace `--dry-run` with `--yes`. When Fly requires the `access:github` label, review the permissions on the existing connector first. Add `--allow-github-label` only if this Sprite should have those permissions. An existing connector can grant access beyond the test repository.

## Check the controller

| Command | Result |
| --- | --- |
| `npm start -- doctor --local` | Checks local versions, Fly commands, and account access. |
| `npm start -- doctor` | Reads saved settings, private Sprite metadata, and service status without waking an idle Sprite. |
| `npm start -- doctor --live` | Can wake the Sprite. Checks the running application, SQLite schema, and GitHub connector. |
| `node bin/sprite-kiln.js doctor --live --json` | Returns one JSON object for automation. |
| `npm start -- install --yes` | Rechecks a registered controller without changing the release or its database. |

The live probe compares the GitHub user ID, private repository ID and main commit with local `gh`. It also reads Actions runs through the connector. It does not register a runner or start a job. A moving main branch can cause a mismatch. Run the check again after the push completes.

Exit code 0 means the requested checks passed. Code 1 means a required check failed. Code 2 means invalid input. Code 3 means the installation or verification is incomplete. Add `--verbose` for timings.

## One database configuration

The build uses `MIX_ENV=prod MIX_TARGET=desktop`. Jidoka starts and owns `Jidoka.Repo.Sqlite`. Kiln's Ash resources, health checks, and migrations use that same Repo. The SQLite-compatible engine is Sediment (Turso). The controller does not require a PostgreSQL server.

- `/home/sprite/kiln/current` points to a release directory named by its SHA-256 digest.
- `/home/sprite/kiln/config/runtime.env` holds the locally generated database and application keys. Back up the keys securely with the data.
- `/home/sprite/kiln/data/state/jidoka.sqlite3` holds the encrypted Jidoka and Kiln tables and migration history.
- Jidoka manages a separate search index for turn history under the same data root. It uses a key derived from the database key.
- The private `kiln` service runs the release. Phoenix listens on loopback port 8080. The health route is `/status`.

The upstream Kiln revision uses PostgreSQL. The export script applies this spike's desktop changes only to a temporary copy. Three Kiln migrations cover Orb data, CI bindings, and the fork controller state. The PostgreSQL job queue and Amp stay disabled.

## Recovery

The default settings file is `~/.config/sprite-kiln/config.json`. Set `SPRITE_KILN_CONFIG` to a different file before an installation to keep multiple controllers separate. Retain the file for future commands. It records the Fly organization, controller ID, ownership label, release digest and repository.

If setup stops, rerun the same install command with the original archive and settings. The installer refuses to replace an unrelated Sprite or switch release digests. It does not delete data or stop a failed deployment automatically. Check the target in Fly if an operation times out. Storage charges can continue while the Sprite is stopped.

```sh
fly sprites info -o eboss kiln-controller
fly sprites services status -o eboss kiln-controller kiln
fly sprites services logs -o eboss kiln-controller kiln
```

Treat diagnostic logs as private. Resolve the reported issue, then rerun `doctor --live`.

## Build a private release

The build scripts are in the source repository. The npm archive contains the installer only. Use a Linux build machine with the same architecture and system libraries as the target. The development build used the default Ubuntu Sprite image, Elixir 1.20.5, OTP 29, Git, OpenSSL, a C/C++ toolchain, and SQLite development libraries.

1. Keep the local `jido_kiln` checkout next to this repository. Run `python3 scripts/export.py` with a fresh `work/source` directory. The export starts from commit `8746eba1e61b700e5bedd90094a5a3ed09d8417b`. The same commit supplies the fork controller, supervision hook, keep-awake helper, runner setup script, and migration. Review those files before each build.
2. Transfer the contents of `work/source` into a new private `~/kiln-build` directory on the Linux build machine. Set the directory mode to 700.
3. Run `bash ~/kiln-build/build.sh` there. The script uses the locked desktop dependencies. It writes `~/kiln.tar.gz` and `~/kiln.tar.gz.sha256`.
4. Run `bash scripts/prove.sh` on the build machine from a copy of this repository's script. It creates an isolated temporary database, verifies the Jidoka schema, and runs the combined migrations twice. It does not use the installed controller data.
5. Copy the archive and checksum to the local `work/` folder. Run the installer with `--release ./work/kiln.tar.gz`.

## Test the private controller

The public `sprite-kiln-test` repository shows the workflow used during the private pilot. Kiln rejects public repositories. The live commands below require a private repository with reviewed IDs and a pinned revision.

The default installation uses `eboss/kiln-controller`. Start with `npm start -- doctor --live`.
The installer can create the Sprite directly from the local package in a clean directory.

### View the Foundry

Open the private Sprite URL with a Fly administrator account. To see the same Phoenix page through your local Fly login, run the proxy and open [localhost on port 4781](http://localhost:4781/).

```sh
fly sprites url -o eboss kiln-controller
fly sprites proxy -o eboss -s kiln-controller 4781:8080
```

Keep the proxy running while you use the local link. The controller can finish a job after you close the page and stop the proxy.

The blue moon marks the sleeping base. One cyan orb represents the controller. Each active fork adds one orb. The scene has four carts. The counters show all active forks and jobs. The fire responds to the workload. Phoenix LiveView updates the scene after the controller saves a change. The count comes from the controller's records. It does not include other Sprites in the organization.

Open **Runs** to inspect the Elixir pipeline. Select a stored run and press **Replay** or drag the time control. Replay reads the stored timings and starts no work. Gold stripes show fork setup. Blue bars show tests. Purple bars show quality jobs. The gray ends show cleanup. Elapsed time includes cleanup. GitHub time ends when the workflow finishes.

Open **Details** to inspect the connector, commit, checkpoint, Sprite IDs and cleanup. The panel is read-only. Pause stops only the animation.

| Workflow | Execution |
| --- | --- |
| [smoke.yml](https://github.com/mikehostetler/sprite-kiln-test/blob/main/.github/workflows/smoke.yml) | GitHub runs the smoke test on `ubuntu-latest`. |
| [ci.yml](https://github.com/mikehostetler/sprite-kiln-test/blob/main/.github/workflows/ci.yml) | The Jido agent assigns fresh forks to queued Elixir jobs. GitHub controls job dependencies. |
| [fork.yml](https://github.com/mikehostetler/sprite-kiln-test/blob/main/.github/workflows/fork.yml) | The private controller watches this workflow. GitHub queues four jobs in parallel. Each job uses a different fork of the same checkpoint. |

The CLI uses the local GitHub CLI for dispatch. The Elixir service discovers the GitHub OAuth connector with `sprite-env connectors find github`. It uses the connector gateway for GitHub API requests. The deployed desktop release excludes the older GitHub App, webhook and PostgreSQL queue. The server source retains those modules.

### Choose a CI goal

The private test repository has a one-line [`.kiln.yml`](https://github.com/mikehostetler/sprite-kiln-test/blob/main/.kiln.yml). Use one of these exact settings.

| Setting | Peak forks | Total forks | Quality checks |
| --- | ---: | ---: | --- |
| `goal: fast` | 7 | 10 | Three jobs run seven checks alongside the four tests. |
| `goal: economy` | 4 | 8 | One job runs the same seven checks in sequence. |

Use the following commands after the base is ready. Wait for cleanup before starting another run.

```sh
npm start -- ci pipeline              # Use the repository setting
npm start -- ci pipeline --economy    # Reduce the fork count for one run
npm start -- ci status --json
```

The workflow builds a small Mix project. It verifies recorded ReqLLM job data and runs the tests on OTP 27 with Elixir 1.18, OTP 28 with Elixir 1.18 and 1.19, and OTP 29 with Elixir 1.20. It uses one warm checkpoint. Three test forks install older toolchains for that job only. The summary runs the Node smoke test.

The agent holds a slot from assignment through cleanup. Slot-seconds measure this time across all slots. Job-seconds measure only the GitHub job intervals. Neither number is a Fly invoice. Use the dashboard to compare timings on the same revision. Each change to the pinned repository, including the goal file, requires review and a pin update. Use the CLI override to try economy without changing the commit.

### Run the private fork test

Use the current Linux release and the matching CLI. The controller needs `fly`, `sprite-env`, `timeout`, and the GitHub connector. The connector must have permission to read the private repository, manage runners, and cancel the test workflow. Each run uses paid Fly resources.

```sh
npm run build
npm start -- ci prepare
npm start -- ci status
```

Wait for `mode` to read `disabled` and `base.status` to read `warm`. The controller saves the ID and checkpoint of `sprite-kiln-test-base`. Repeating `ci prepare` checks the existing base. The stopped Sprite retains its disk and can incur storage charges.

```sh
npm start -- ci run
npm start -- ci status
```

`npm run fork-test` builds the CLI and runs `ci run`. Both commands return after dispatch. A successful exit confirms dispatch only. Read `controller.last` in the JSON output after the run. Check that `trial` matches the filter from dispatch, `outcome` is `success`, and `cleanup` is `complete`.

```sh
node bin/sprite-kiln.js ci status --json | jq '.controller'
```

To test independent operation, start a watch. Then dispatch from another terminal or from GitHub. Use a new 12-character lowercase hexadecimal trial ID.

```sh
npm start -- ci enable
gh workflow run fork.yml -R mikehostetler/sprite-kiln-test --ref main -f trial="$(openssl rand -hex 6)"
npm start -- ci status
npm start -- ci disable
```

| Command | Controller behavior |
| --- | --- |
| `ci prepare` | Installs the verified runner on a private base once. Takes a checkpoint before any registration or checkout. Stops the base warm. |
| `ci enable` | Polls GitHub for up to ten minutes. Accepts at most three trusted runs, one at a time. |
| `ci run` | Accepts only the requested trial. Stops intake when it claims the run. |
| `ci status` | Shows the current step, run ID, Sprite IDs, runner IDs, last result, and cleanup state. This can wake the Sprite. |
| `ci disable` | Stops new intake. The service finishes active work and cleanup. |

The CLI supplies a 35-minute Fly grant for the dedicated `sprite-kiln-test-` prefix. Reserve that prefix for the base and its disposable workers. The controller encrypts the grant with the Jidoka vault. It clears the saved grant after the watch and active cleanup end. The grant expires at Fly. The controller keeps itself awake while it has work. A service restart resumes an idle watch. If a restart interrupts a job, the service attempts cancellation and cleanup without replaying the job.

Only the reviewed `fork.yml` and `ci.yml` dispatches on `mikehostetler/sprite-kiln-test` are eligible. Both the CLI and the Elixir policy pin the commit. Update `src/ci.ts` and `jido_kiln/lib/jido_kiln/ci/fork_controller/github.ex` together after review. Rebuild and deploy before using another revision.

### Fork isolation

The controller checks the base ID, private access and checkpoint before it forks. It waits for four clean forks before it requests one registration for each job through the GitHub connector. All four jobs write distinct markers at the same path and check them again after 45 seconds. This leaves time to watch the fire, carts and orbs.

The controller checks that all four GitHub job intervals overlap. The result is in `controller.last.overlap_seconds`. It removes the temporary forks and registrations. The base stays asleep and can supply the same checkpoint for the next workflow.

This test checks filesystem isolation and reported access. It does not prove network isolation. Use only trusted jobs. If status shows `cleanup_required`, check the recorded resource IDs in Fly and GitHub before manual cleanup.

### Restart and storage

To repeat the storage test, check the controller ID with `fly sprites info -o eboss kiln-controller`. Run `bash scripts/recovery.sh CONTROLLER_ID` during a quiet period. This test creates a disabled repository binding, restarts Kiln, cold-stops and starts the Sprite, then repeats installation.

The test joins `kiln_ci_repositories` to `jidoka_runtime_work` and compares the instance ID, definition version, binding digest, and state across restarts. The build uses 18 Jidoka migrations and three Kiln migrations.

The pinned AshAuthentication dependency warns that desktop storage lacks row locking for concurrent token revocation. Keep the application private.
