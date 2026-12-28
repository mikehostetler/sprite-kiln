#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$HOME/kiln-build/_build/desktop_prod/rel/jido_kiln"
export JIDOKA_HOME="$(mktemp -d)"
mkdir "$JIDOKA_HOME/state"
export SECRET_KEY_BASE="$(openssl rand -hex 64)"
export JIDOKA_DATABASE_KEY_HEX="$(openssl rand -hex 32)"
bin/jido_kiln eval '
:desktop = Jidoka.Storage.target()
Jidoka.Repo.Sqlite = Jidoka.Storage.repo()
:ok = Jidoka.Release.migrate()
:ok = Jidoka.Release.schema_check()
true = File.regular?(Jidoka.Storage.database_path())
'
bin/jido_kiln eval 'Jido.Kiln.Installation.migrate()'
bin/jido_kiln eval 'Jido.Kiln.Installation.migrate()'
