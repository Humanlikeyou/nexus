#!/bin/zsh
# Amara OS slap sound, root helper (Taisun 2026-12-11). Installed by install.sh as a LaunchDaemon (root), because
# spank reads the accelerometer through IOKit HID, which needs root; Amara OS itself never runs as root.
#
# Every TICK seconds: spank runs only while the Settings switch is on (FLAG has "enabled":true, written by
# commands/spank.rs) AND the Amara OS app is running. Otherwise it is stopped (switch off, app quit or crashed).
# The flag is a user-owned file: it is only grepped for one boolean (no symlinks, at most 64 bytes); nothing from
# it reaches a command line. spank's arguments are fixed.
FLAG="${AMARA_SPANK_FLAG:-__FLAG__}"
# The root-owned copy install.sh makes (root:wheel 755 in a root-owned dir), never a path a user process could
# replace. The AMARA_SPANK_* overrides exist for tests; installed, the environment comes only from the root-owned
# LaunchDaemon plist.
SPANK="${AMARA_SPANK_BIN:-/Library/Application Support/AmaraSpank/spank}"
APP_RE="${AMARA_SPANK_APP_RE:-/Applications/Amara OS.app/Contents/MacOS/nexus\$}"
TICK="${AMARA_SPANK_TICK:-2}"
pid=""

stop_spank() {
  [[ -n "$pid" ]] || return
  kill "$pid" 2>/dev/null
  for _ in 1 2 3 4 5; do kill -0 "$pid" 2>/dev/null || break; sleep 0.2; done
  kill -9 "$pid" 2>/dev/null
  pid=""
}
trap 'stop_spank; exit 0' TERM INT

wanted() {
  [[ -f "$FLAG" && ! -L "$FLAG" ]] || return 1
  local size; size=$(stat -f %z "$FLAG" 2>/dev/null) || return 1
  (( ${size:-999} <= 64 )) || return 1
  grep -Eq '"enabled": ?true' "$FLAG" || return 1
  pgrep -f "$APP_RE" >/dev/null
}

while true; do
  if wanted; then
    if [[ -z "$pid" ]] || ! kill -0 "$pid" 2>/dev/null; then
      "$SPANK" --sexy &
      pid=$!
      echo "$(date '+%F %T') on (pid $pid)"
    fi
  elif [[ -n "$pid" ]]; then
    stop_spank
    echo "$(date '+%F %T') off"
  fi
  sleep "$TICK"
done
