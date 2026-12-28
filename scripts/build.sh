#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$HOME/kiln-build"
export MIX_ENV=prod MIX_TARGET=desktop ERL_FLAGS="+S 6:6"
mix local.hex --force
mix local.rebar --force
mix deps.get --only prod --check-locked
mix compile
mix release --overwrite
cd _build/desktop_prod/rel/jido_kiln
printf '%s\n' "$(uname -m)" > KILN_ARCH
tar -czf "$HOME/kiln.tar.gz" .
cd "$HOME"
sha256sum kiln.tar.gz | tee kiln.tar.gz.sha256
