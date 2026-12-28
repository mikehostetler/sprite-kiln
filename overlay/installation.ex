defmodule Jido.Kiln.Installation do
  @moduledoc "Migrate and check Kiln with the embedded Jidoka desktop Repo."
  alias Jidoka.Repo.Sqlite, as: Repo

  def migrate do
    :desktop = Jidoka.Storage.target()
    Repo = Jidoka.Storage.repo()
    :ok = Jidoka.Release.migrate()
    {:ok, _, _} = Ecto.Migrator.with_repo(Repo, fn repo ->
      Ecto.Migrator.run(repo, Application.app_dir(:jido_kiln, "priv/repo/migrations"), :up, all: true)
    end)
    :ok = Jidoka.Release.schema_check()
  end

  def status do
    :ok = Jidoka.Release.check_schema()
    :desktop = Jidoka.Storage.target()
    Repo = Jidoka.Storage.repo()
    Ecto.Adapters.Sediment = Repo.__adapter__()
    true = is_pid(Process.whereis(Jidoka.Jido))
    true = is_pid(Process.whereis(Jido.Kiln.Supervisor))
    [] = Jido.Kiln.CI.pools()
    :off = Application.fetch_env!(:jido_kiln, :orbs).mode
    true = is_pid(Process.whereis(Jido.Kiln.CI.ForkController))
    true = is_pid(Process.whereis(Jido.Kiln.ControllerHold))
    %{rows: [[3]]} = Repo.query!("SELECT count(*) FROM schema_migrations WHERE version IN (20261228000000,20261228000001,20261228000006)")
    %{rows: [[count]]} = Repo.query!("SELECT count(*) FROM jidoka_agent_revision")
    true = count > 0
    %{rows: [[version]]} = Repo.query!("SELECT sqlite_version()")
    IO.puts(Jason.encode!(%{target: "desktop", repo: inspect(Repo), sqlite: version,
      definitions: count, release: to_string(Application.spec(:jido_kiln, :vsn))}))
  end
end
