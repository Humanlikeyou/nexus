# Slap sound helper (Taisun 2026-12-11, decision 0091)

taigrr/spank (MIT) plays a sound when you slap the MacBook. It reads the accelerometer through IOKit HID,
which needs root. Amara OS never runs as root, so this root LaunchDaemon runs `/usr/local/bin/spank --sexy`
only while Settings › General › Slap sound is on AND Amara OS is open, and stops it within ~2 s otherwise.
Root runs a root-owned copy (`/Library/Application Support/AmaraSpank/spank`, made by install.sh), never
`/usr/local/bin/spank` itself; re-run install.sh after updating spank.

- One-time install: just turn the switch on. The first time, Amara OS runs the bundled copy of install.sh
  (`Amara OS.app/Contents/Resources/spank-guard/`) through macOS's administrator prompt (spank_install_helper).
  By hand instead: `sudo ~/projects/nexus-amara-noop/scripts/spank-guard/install.sh`
- Remove: `sudo ~/projects/nexus-amara-noop/scripts/spank-guard/uninstall.sh`
- Log: `/var/log/amara-spank.log`
- The switch writes `~/Library/Application Support/com.taisun.nexus/spank.json` (`{"enabled":true}`) via
  `commands/spank.rs`. The helper only greps that file for one boolean (no symlinks, <= 64 bytes); spank's
  arguments are fixed. The app is "open" when `/Applications/Amara OS.app/Contents/MacOS/nexus` runs with no
  arguments (Hermes's `nexus mcp-life` children don't count).
- Tested without root (fake spank + fake app, env overrides): off/no-app, on/no-app, on+app, switch off,
  on again, app quit, spank died -> restarted, symlinked flag, oversized flag, helper stopped. 10/10.
