#!/usr/bin/env bash
# This integration test runs on a development Sprite only. No jobs are admitted.
set -euo pipefail
cd /home/sprite/kiln
test "$(cat owner)" = "$1"
. config/runtime.env
[[ "$2" =~ ^[1-9][0-9]*$ ]]
if [ "$3" = bind ]; then
  current/bin/jido_kiln rpc "repo = Jido.Kiln.CI.bind_repo($2); :disabled = repo.state; false = repo.enabled"
fi
current/bin/jido_kiln rpc "
  alias Jidoka.Repo.Sqlite, as: Repo
  Repo = Jidoka.Storage.repo()
  %{rows: [[id, version, state, agent, digest]]} =
    Repo.query!(\"SELECT k.id, k.definition_version, k.state, j.definition_id, j.binding_digest
                  FROM kiln_ci_repositories AS k JOIN jidoka_runtime_work AS j
                  ON j.agent_id = k.id AND k.definition_version = j.definition_version
                  WHERE k.repo_id = $2 AND k.enabled = 0\")
  true = is_binary(digest) and byte_size(digest) > 0
  IO.puts(Jason.encode!(%{id: id, revision: version, state: state, agent: agent, binding: digest}))
"
