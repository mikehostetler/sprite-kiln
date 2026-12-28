"""Create a build-only tree from the pinned Kiln revision. Never edit the checkout."""
import shutil
import subprocess
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
source = root.parent / "jido_kiln"
dest = root / "work" / "source"
revision = "8746eba1e61b700e5bedd90094a5a3ed09d8417b"
dest.mkdir(parents=True, exist_ok=False)
stream = subprocess.check_output(["git", "-C", str(source), "archive", revision,
                                 "mix.exs", "mix.lock", "lib", "config", "priv", "rel", "LICENSE"])

subprocess.run(["tar", "-xf", "-", "-C", str(dest)], input=stream, check=True)

def replace(file, before, after):
    path = dest / file
    text = path.read_text()
    if text.count(before) != 1:
        sys.exit("Unexpected source in " + file)
    path.write_text(text.replace(before, after))

replace("mix.exs", '{:ash_postgres, "~> 2.16"},',
        '{:ash_sqlite, "~> 0.3.1"},\n      {:ecto_sediment, "== 0.2.0-beta.2"},')
replace("config/config.exs", "ecto_repos: [Jido.Kiln.Repo]", "ecto_repos: [Jidoka.Repo.Sqlite]")
replace("config/config.exs", "config :jidoka, autostart: false, repo: Jido.Kiln.Repo",
        (root / "overlay/storage.exs").read_text())
replace("config/config.exs", "import Config", "import Config\nconfig :jido_kiln, desktop_dashboard: true")
# This release uses the connector and private LiveView. Keep the GitHub App,
# webhook, PostgreSQL job queue and server dashboard in the server build.
for module in ("app", "controller", "dispatch", "github", "pilot", "pool", "queue",
               "report", "settings", "sprites"):
    (dest / "lib/jido_kiln/ci" / (module + ".ex")).unlink()
for path in ("lib/jido_kiln_web/ci_hook.ex", "lib/jido_kiln_web/live/home_live.ex",
             "lib/jido_kiln_web/live/home_live.html.heex", "priv/ci/provision.sh", "priv/ci/run.sh",
             "priv/static/assets/workshop.jpg", "priv/static/assets/kiln.js",
             "priv/static/assets/kiln.css", "priv/static/assets/app.js"):
    (dest / path).unlink()
shutil.copyfile(root / "overlay/runtime.exs", dest / "config/runtime.exs")
# Jidoka.Supervisor owns the only Repo. Use it directly for Kiln's raw queries.
replace("lib/jido_kiln/application.ex", "      Jido.Kiln.Repo,\n", "")
(dest / "lib/jido_kiln/repo.ex").unlink()
for file in (dest / "lib").rglob("*.ex"):
    text = file.read_text()
    for before, after in [("{CI, Repo}", "CI"), ("{Repo, Runtime}", "Runtime"), ("{AmpProvider, Repo}", "AmpProvider")]:
        text = text.replace("alias Jido.Kiln." + before,
                            "alias Jido.Kiln." + after + "\n  alias Jidoka.Repo.Sqlite, as: Repo")
    text = text.replace("alias Jido.Kiln.Repo\n", "alias Jidoka.Repo.Sqlite, as: Repo\n")
    text = text.replace("AshPostgres.DataLayer", "AshSqlite.DataLayer").replace(
        "  postgres do", "  sqlite do").replace("repo(Jido.Kiln.Repo)", "repo(&Jidoka.Repo.Sqlite.ash_repo/2)")
    file.write_text(text)
# Keep the bindings. The fork worker does not use the PostgreSQL queue.
migrations = dest / "priv/repo/migrations"
for migration in migrations.glob("*.exs"):
    if migration.name.endswith("install_kiln.exs"):
        text = migration.read_text().replace("    Jidoka.Migrator.up(version: 19)", "").replace(
            "    Jidoka.Migrator.down(version: 1)", "")
        migration.write_text(text)
    elif migration.name.endswith("install_ci.exs"):
        text = migration.read_text().split("    create table(:kiln_ci_jobs")[0]
        additions = next(migrations.glob("*disposable_ci.exs")).read_text().split(
            "    alter table(:kiln_ci_repositories) do")[1].split("    end")[0]
        migration.write_text(text.replace("      add(:repo_id, :bigint, null: false)",
                             "      add(:repo_id, :bigint, null: false)" + additions) + "  end\nend\n")
for migration in migrations.glob("*.exs"):
    if not migration.name.endswith(("install_kiln.exs", "install_ci.exs", "fork_controller.exs")):
        migration.unlink()
shutil.copyfile(root / "overlay/installation.ex",dest / "lib/jido_kiln/installation.ex")
lock = dest / "mix.lock"
lines = lock.read_text().splitlines()
extra = (root / "overlay/desktop.lock").read_text().splitlines()
lock.write_text("\n".join(["%{", *sorted(lines[1:-1]+extra), "}", ""]))
shutil.copyfile(root / "scripts/build.sh", dest / "build.sh")

# Stop if a change in the export leaves a second database configuration.
assert "KILN_DATABASE_URL" not in (dest / "config/runtime.exs").read_text()
assert not (dest / "lib/jido_kiln/repo.ex").exists()
resources = [p for p in (dest / "lib").rglob("*.ex") if "AshSqlite.DataLayer" in p.read_text()]
assert len(resources) == 5
assert all("repo(&Jidoka.Repo.Sqlite.ash_repo/2)" in p.read_text() for p in resources)
print("Exported Kiln for the shared Jidoka desktop Repo to", dest)
