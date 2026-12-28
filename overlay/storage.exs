# Use the embedded runtime's desktop configuration for all Kiln resources.
:desktop = config_target()
config :jidoka,
  autostart: false,
  authentication: %{profile: :desktop},
  ecto_repos: [Jidoka.Repo.Sqlite],
  storage: %{
    target: :desktop,
    data_layer: AshSqlite.DataLayer,
    repo: Jidoka.Repo.Sqlite,
    migration_path: "priv/repo/sqlite/migrations",
    snapshot_path: "priv/repo/sqlite/resource_snapshots",
    release: :jidoka_desktop
  }

config :jidoka, Jidoka.Repo.Sqlite, priv: "priv/repo/sqlite"
