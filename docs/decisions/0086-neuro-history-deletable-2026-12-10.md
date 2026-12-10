# 0086: Neuro sessions can be deleted, confirm-only (Taisun, 2026-12-10)

**Taisun's words (Claude Code chat, 2026-12-10, 12:2x JST):** "can you make the neuro history deletable. I have old sessions in there that were just test etc"

**Which earlier rules this lifts:** decision 0007 #4 ("No recording delete path at all") and the last open line of
`.claude/rules/muse-recordings.md` (`remove_confirmed_recordings` must not exist until he confirms the delete path may exist).
The rest of `muse-recordings.md` stands: no sweeper, no startup purge, no timer, no migration; the 90-day retention still only
computes `expiring` and waits for him; readers stay read-only.

**Exact action approved:** one command, `remove_confirmed_recordings` (`src-tauri/src/commands/recordings_remove.rs`), reached
only from `RecordingsAdapter.removeConfirmed`, which is called only from a confirmation dialog listing the exact sessions he
ticked:
- Session settings › **Delete sessions** (new): whole sessions (the saved session file, its raw recording and the recording's
  `.bands.json` cache).
- Session settings › Keep raw recordings › Review (existing 90-day dialog): raw recordings only; the session summary stays.

**How it removes (the safe choice, since Muse recordings are sacred):** nothing is unlinked. Each file is *renamed* into
`<data>/deleted/neuro/<UTC time>/{replays,sessions}/` with a `manifest.json` naming where each file came from, so any removal
can be put back by moving the files back. The space is freed only when that folder is emptied by hand.

**Guards:** `confirmedByUser` must be true or nothing moves; ids are matched against the live recordings list and every path is
rebuilt from validated names (the caller never sends a path); the recording being written is refused; a link in place of a
file is never followed; a name already in the Deleted folder is never overwritten; at most 1000 ids per call.

**Not done:** no restore button (move the files back by hand, or ask Claude Code); records keyed by a deleted session id
elsewhere (biofeedback notes, Hemi-Sync marks, Amara's activity line) are left as they are and no longer show with a session.
