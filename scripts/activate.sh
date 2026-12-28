#!/usr/bin/env bash
# Runs on the target Sprite, under the sprite account.
set -euo pipefail
umask 077
archive=$1
digest=$2
marker=$3
test "$(id -un)" = sprite
test "$HOME" = /home/sprite
cd "$HOME"
test "$archive" = "$HOME/${marker#kiln:}.tar.gz"
test ! -L "$archive"
test -f "$archive"
# Fly file push can preserve mode 0600 but set the file owner to root.
if test "$(stat -c %u "$archive")" = 0; then
  sudo -n chown --no-dereference sprite:sprite "$archive"
fi
chmod 600 "$archive"
printf '%s  %s\n' "$digest" "$archive" | sha256sum --check --status
test "$(tar -xOf "$archive" ./KILN_ARCH)" = "$(uname -m)"
if mkdir kiln; then
  printf '%s\n' "$marker" >kiln/owner
fi
cd kiln
test "$(cat owner)" = "$marker"
exec 9>install.lock
flock -n 9
mkdir -p releases data/state config
if test -L current; then
  test "$(readlink current)" = "releases/$digest"
  test -s config/runtime.env
  unlink "$archive"
  exit 0
fi
if ! test -e config/runtime.env; then
  test ! -e data/state/jidoka.sqlite3
  {
    printf 'export SECRET_KEY_BASE=%s\n' "$(openssl rand -hex 64)"
    printf 'export JIDOKA_DATABASE_KEY_HEX=%s\n' "$(openssl rand -hex 32)"
    printf 'export RELEASE_COOKIE=%s\n' "$(openssl rand -hex 48)"
    echo 'export JIDOKA_HOME=/home/sprite/kiln/data'
    if [[ ${4:-} =~ ^[a-z0-9-]+\.sprites\.app$ ]]; then
      printf 'export KILN_WEB_HOST=%s\n' "$4"
    fi
    echo 'export ERL_FLAGS="+S 2:2"'
    echo 'export SHELL=/bin/bash'
  } >config/runtime.tmp
  mv config/runtime.tmp config/runtime.env
fi
. config/runtime.env
test "${#JIDOKA_DATABASE_KEY_HEX}" = 64
test "${#SECRET_KEY_BASE}" = 128
if ! test -d "releases/$digest"; then
  stage=$(mktemp -d releases/staging.XXXXXXXX)
  tar -xzf "$archive" -C "$stage" --no-same-owner
  "$stage/bin/jido_kiln" version
  mv "$stage" "releases/$digest"
fi
"releases/$digest/bin/jido_kiln" eval 'Jido.Kiln.Installation.migrate()'
cat >start <<'START'
#!/bin/bash
set -eu
umask 077
cd /home/sprite/kiln
. config/runtime.env
export PHX_SERVER=true
exec current/bin/jido_kiln start
START
chmod 700 start
ln -s "releases/$digest" current
unlink "$archive"
