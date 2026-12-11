#!/bin/bash
# One-time setup for Amara OS's slap sound. Settings › General › Slap sound › Set up… runs it (macOS asks for the
# password); or by hand:  sudo ~/projects/nexus-amara-noop/scripts/spank-guard/install.sh
# Installs a root helper that runs spank only while Settings › Slap sound is on and Amara OS is open.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run it with sudo."; exit 1; }
[ -x /usr/local/bin/spank ] || { echo "spank isn't at /usr/local/bin/spank."; exit 1; }
# The user whose Amara OS switch counts: the argument (Settings › Set up… runs this through macOS's administrator
# prompt, where SUDO_USER isn't set), else the account that ran sudo.
TARGET_USER="${1:-${SUDO_USER:-}}"
[[ "$TARGET_USER" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "Run it with sudo from your account."; exit 1; }
USER_HOME="$(dscl . -read "/Users/$TARGET_USER" NFSHomeDirectory | awk '{print $2}')"
[ -d "$USER_HOME" ] || { echo "No home folder for $TARGET_USER."; exit 1; }
# Settings › Slap sound runs this as text built into the app (spank.rs), with the helper and plist in
# AMARA_GUARD_SRC / AMARA_PLIST_SRC, so no file a user process could edit is ever run as root (security review
# 2026-12-11). Run by hand with sudo, it reads the files next to it.
if [ -n "${AMARA_GUARD_SRC:-}" ] && [ -n "${AMARA_PLIST_SRC:-}" ]; then
  guard_src() { printf '%s\n' "$AMARA_GUARD_SRC"; }
  plist_src() { printf '%s\n' "$AMARA_PLIST_SRC"; }
else
  HERE="$(cd "$(dirname "$0")" && pwd)"
  guard_src() { cat "$HERE/amara-spank-guard.sh"; }
  plist_src() { cat "$HERE/com.taisun.amara-spank.plist"; }
fi
DEST="/Library/Application Support/AmaraSpank"
PLIST=/Library/LaunchDaemons/com.taisun.amara-spank.plist
mkdir -p "$DEST"
guard_src | sed "s|__FLAG__|$USER_HOME/Library/Application Support/com.taisun.nexus/spank.json|" > "$DEST/amara-spank-guard.sh"
# Root runs its own copy of spank, so nothing writable by a user process is ever executed as root
# (security review 2026-12-11). Re-run install.sh after updating spank.
install -o root -g wheel -m 755 /usr/local/bin/spank "$DEST/spank"
plist_src > "$PLIST"
chown -R root:wheel "$DEST" "$PLIST"
chmod 755 "$DEST" "$DEST/amara-spank-guard.sh"; chmod 644 "$PLIST"
plutil -lint -s "$PLIST"
pkill -x spank 2>/dev/null || true          # a spank you started by hand, so it isn't heard twice
launchctl bootout system/com.taisun.amara-spank 2>/dev/null || true
launchctl bootstrap system "$PLIST"
echo "Done. Turn on Settings › General › Slap sound in Amara OS. Log: /var/log/amara-spank.log"
