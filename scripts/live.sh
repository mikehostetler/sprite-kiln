#!/usr/bin/env bash
set -euo pipefail
cd /home/sprite/kiln
test "$(cat owner)" = "$1"
test "$(readlink current)" = "releases/$2"
test -s data/state/jidoka.sqlite3
test "$(stat -c %a config/runtime.env)" = 600
test "$(curl --fail --silent --max-time 5 http://127.0.0.1:8080/status)" = ok
curl --fail --silent --max-time 8 -o /dev/null http://127.0.0.1:8080/
. config/runtime.env
current/bin/jido_kiln rpc 'Jido.Kiln.Installation.status()'
