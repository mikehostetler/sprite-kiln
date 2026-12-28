#!/usr/bin/env bash
# Explicit cold-restart test for the private fixture. Confirm the exact controller ID.
set -euo pipefail
cd "$(dirname "$0")/.."
config=${SPRITE_KILN_CONFIG:-${XDG_CONFIG_HOME:-$HOME/.config}/sprite-kiln/config.json}
org=$(jq -er .org "$config")
name=$(jq -er .controller "$config")
marker=$(jq -er .marker "$config")
id=$(jq -er .id "$config")
repo=$(jq -er .repository "$config")
test "$name" = kiln-controller
test "$id" = "${1:?Pass the confirmed controller ID to restart}"
test "$repo" = mikehostetler/sprite-kiln-test
repo_id=$(gh api "repos/$repo" --jq 'select(.private) | .id')
check_target() {
  fly sprites info -o "$org" "$name" --json | jq -e --arg id "$id" --arg marker "$marker" \
    '.id == $id and .url_settings.auth == "sprite" and (.labels | index($marker) != null)' >/dev/null
}
binding() {
  fly sprites exec -o "$org" -s "$name" --stdin --no-port-forward -- \
    /bin/bash -s -- "$marker" "$repo_id" "$1" <scripts/binding.sh | jq -ceS .
}
verify() {
  check_target
  for trial in {1..30}; do
    if fly sprites exec -o "$org" -s "$name" --no-port-forward -- \
       curl --max-time 4 -fs http://127.0.0.1:8080/status | grep -qx ok; then
      test "$(binding read)" = "$before"
      echo "Verified the same disabled Kiln binding and Jidoka instance after $1."
      return
    fi
    sleep 2
  done
  echo 'Service failed to become ready.' >&2
  exit 1
}
check_target
before=$(binding bind)
test -n "$before"
fly sprites services restart -o "$org" "$name" kiln --yes
verify 'service restart'
fly sprites stop -o "$org" "$name" --cold --yes
fly sprites info -o "$org" "$name" --json | jq -e '.status != "running"'
node bin/sprite-kiln.js doctor
check_target
fly sprites start -o "$org" "$name" --cold
verify 'cold boot'
node bin/sprite-kiln.js doctor --live
node bin/sprite-kiln.js install --yes
verify 'repeat install'
