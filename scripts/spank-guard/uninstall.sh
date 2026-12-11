#!/bin/bash
# Removes the slap-sound helper:  sudo ~/projects/nexus-amara-noop/scripts/spank-guard/uninstall.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run it with sudo."; exit 1; }
launchctl bootout system/com.taisun.amara-spank 2>/dev/null || true
pkill -x spank 2>/dev/null || true
rm -f /Library/LaunchDaemons/com.taisun.amara-spank.plist
rm -rf "/Library/Application Support/AmaraSpank"
echo "Removed. (spank itself stays at /usr/local/bin/spank.)"
