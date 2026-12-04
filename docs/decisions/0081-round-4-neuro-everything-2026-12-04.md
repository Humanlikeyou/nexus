# 0081: Round 4 Neuro: every feature on the page, calibration first (Taisun, 2026-12-04)

**Taisun's words (Claude Code chat, 2026-12-04, evening):** "Give me a new mock up of neuro with all of the features in the pages that we've been developing for weeks cause I don't see them. They look like they've been wiped away. They need to be in there and they need to look modern and premium UIUX." Then: "So where is the neural feedback the bio feedback the calibrations before every session?" Mock-ups 15–18 were added on the canvas (page "Round 4 · Neuro"). Then: "Begin".

Supersedes the folds of 0080 (Hemi-Sync, trends and the Muse journey one click under the cards): nothing on Neuro is folded away now.

**Phase 1 built (mock-ups 15 and 18, `NeuroCards.tsx`, `NeuroCards.css`, `NeuroScreen.tsx`):**
- Header: Mind–Body · Neuro eyebrow, 40 px Neuro, headset chip and recovery now; Disconnect, Calibrate (optional) and Training under the tab bar.
- Start a session: sensor contact (live fit, else the last recording's contact), "What would you like from this session?" (the real goals), Session type (the goal's protocol variants, e.g. Calm & Relax / Relaxed Flow), How long, "Try this" (the protocol's own prompt) with the last "What helped?" note, the session path (1 Calibration · 2 Neurofeedback · 3 Biofeedback · 4 After-session rest), and **"Calibrate, then start N-minute Goal"** with "Skip calibration" beside it.
- Calibrate, then start: opens Neuro › Calibration; when it is done ("Continue to a session") or skipped there, the session starts. Calibration stays optional (decision 0058): it is the default first step, never a block. Taisun was asked whether it should be required; no answer yet, so the drawn default (with Skip) is built.
- Last session: time in target (or calm), Focus and Calm against his usual, calm minute by minute, that morning's recovery / HRV / resting HR / sleep, Open recording, Session history.
- Brainwave rings: the 0045 band ring and live Now ring, the session visualizer (vibrating strings), duration against usual, and the session journey (each day opens its recording).
- Live: Band powers with 60-second sparklines and the trained band highlighted | Live signal · µV with signal diagnostics.
- Hemi-Sync and the Muse: the full Hemi-Sync section, open.
- Over time: Neuro trends, open.
- Recent sessions (pick one) | Session summary (in target, calm, focus, calm averages, samples, Open recording).
- Training and calibration: your resting baseline (or "Calibrate now"), protocol settings (protocol, target features, planned length, reward rate, sound, volume, visual feedback), session records, and the biofeedback sensors (EEG, motion, PPG, RR from the strap, HRV, heart-rate estimate).
- Copy: the two biofeedback "not available" lines no longer name NOOP (internal name).

**Phase 2 built (mock-up 16):** in a guided session, a step bar (Calibration done or skipped · Fit · Baseline · Neurofeedback with the elapsed time · After); the step and Amara's light in a large card (8 of 12); beside it Right now (status, session time, time in target so far, focus, calm, the Calm ring, calibration progress, heart rate estimate from the forehead PPG, HRV status from the strap, protocol) and the live Band powers; the live signal and diagnostics under "Live signal and diagnostics" (open while streaming). Live HRV is not computed during a session (only the strap's RMSSD in the session record afterwards), so Right now says so instead of showing a number. The Calibration view now tells Neuro whether it was recorded or skipped.

**Phase 3 built (mock-up 18):** Neuro › Calibration as "step 1, before every session": r3 header, the current step (Before you start / Checking the headset / Eyes open / Eyes closed) in a sand card beside your resting baseline as big numbers (alpha eyes open and closed with usual ranges, alpha peak, alpha reactivity) with the full sentences kept under them; the report's two conditions side by side. Neuro › Training as "steps 2 and 3": protocol settings (mint) beside the biofeedback sensors (blue), then session records | trends, then before and after. Same pill tabs as the Neuro page.

**Phase 4 built (mock-up 17):** Neuro history with the r3 header and Start session; the keep-raw-recordings strip at the top; the recordings as a rail (channel filter; date, protocol, length, channels, focus · calm and raw-file status per row; over-90-day rows dashed) beside the open recording, which opens the newest by default. The recording beside the rail has an h2 ("Recording · date") and no breadcrumb; its read-back is unchanged (summary tiles, This session with Hemi-Sync, body context, note and Ask Amara, raw EEG with window and scrubber, heart and motion, band power over the session). Fix found on the way: switching recordings now starts the new one at its own position and window (the view is keyed by recording), instead of keeping the previous one's.

All four Round 4 mock-ups (15–18) are built.

**Note:** `.claude/rules/design-boundary.md` keeps Claude Code out of design work; this build follows Taisun's direct request, as 0078–0080 did.

**Fix pass, 2026-12-04 night (Taisun: "Then stop wasting my time ... fix it!"):** measured against mock-ups 15, 17 and 18 at the same content width (headings and buttons read from the artboards and the app):
- Card titles 17 px semibold (21 px for Brainwave rings and the step-view cards), step titles 34 px, regular buttons 44 px, small buttons and switches 34 px, notes in the step views 13 px.
- Brainwave rings: the Now ring always has its own column; at rest its five loops lie flat with "Live bands while Muse streams" (0045 panel 2), even when the last session has no band data.
- Last session: Focus and Calm beside the big number.
- Neuro history (17): the rail filters by kind (All · Training · Hemi-Sync · Recordings; Hemi-Sync from Hemi-Sync's own linked sessions); each row has its score chip and a bar; the open recording's summary is one card with Started, Length, Protocol, Time in target, Avg focus · calm, Strongest band, and sensor contact chips.
- Calibration and Training (18): the five-step strip (each step opens its view), Step 1 with the headset check inside Before you start, Eyes open and Eyes closed cards with progress beside the baseline, the calibration report; Training as Step 2 (Protocol settings | Feedback, live), Step 3 (Biofeedback sensors as status rows | Your body, this session), Steps 4 and 5 (Before and after | Session records, then trends).
- Not drawn from 18 because there is no such data: per-sensor contact percentages, live HRV, "Last calibrated" time.
