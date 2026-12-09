# 0070: Strap takeover approved, build gate on (Taisun, 2026-12-03)

**Taisun's words (Claude Code chat, 2026-12-03, after the task 19–22 handoff):** "Ok to take over"

**Exact action approved and taken:** `STRAP_SYNC_ENABLED` in `src-tauri/src/commands/whoop/sync.rs` flipped from `false` to `true`, on branch `noop-integration` in `~/projects/nexus-amara-noop`, as a local commit. Nothing pushed or merged.

**What the flip does and doesn't do:**
- Turning the gate on starts nothing by itself. Amara's strap sync runs only when all three hold (`gate()` in `sync.rs`):
  1. the build gate is on (this decision);
  2. the `whoop-owner` marker says `amara`, written only by "Let Amara own the strap" in Settings › Health data after the native approval dialog;
  3. NOOP is not running.
- Claude Code did not quit NOOP, connect to the strap, press the takeover button, build or install the Mac app. Those steps are Taisun's, in the app.
- Undo: "Give the strap back to NOOP" (removes the marker; NOOP can pair again), or flip the constant back.

**Logic fix shipped with the flip:** `useStrapOn` (`src-console/fitness/NoopPages.tsx`) read only `enabled`, so the strap-only controls would have said "Amara owns the strap" as soon as the gate was on. It now needs `enabled && amaraOwns`.

**Unblocked for coding (each still its own task and commit):** task 19 strap rename and live feature-flag / wear-location reads; task 20 live 100 Hz IMU capture (bounded, user-started); task 21 the live 60-second seated HRV reading; task 22 the Live Body Console's interactive half. Testing them against the real strap needs the takeover done in the app first.

**Still open, not covered by these words:** NOOP.app retirement, old-store deletion and any other item in `tasks/NOOP-DELETE-CHECKLIST.md`.

## Amendment 2026-12-09: NOOP's strap haptics and controls in Amara

Taisun: "I just tried to buzz the strap and it didn't work. the buttons in settings don't work. and it didn't
buzz with the breath like in the noop app. make sure all strap capabilities in Noop are available in Amara".
Cause: Amara's strap command set had no haptic action at all, Settings › WHOOP 4 ran on a placeholder adapter
(connected hard-coded false, actions unwired), and Breathe's Test buzz was hard-disabled.
Added, with NOOP's own WHOOP 4.0 bodies: one-shot Buzz (RUN_HAPTICS_PATTERN preset 2 × 3 loops + RUN_ALARM,
#921), haptic pulses (breath cues inhale 1 / exhale 2, NOOP BreathPacer), Stop buzz, Sync now, the strap's own
alarm (SET_CLOCK both forms then SET_ALARM_TIME rev 1, GET_ALARM_TIME readback, DISABLE_ALARM), Haptic Clock
(NOOP HapticClock), Calm me (NOOP HRDownPacer) and Resonance pacing. Reboot is left out: NOOP's own reboot
is ignored by a WHOOP 4.0 (#235). Not in Amara yet (stated in the app): NOOP's automations (inactivity buzz,
double-tap actions, lock on walk-away, wrist alerts), Lucid dream cues, the smart wake window, the resonance sweep.
