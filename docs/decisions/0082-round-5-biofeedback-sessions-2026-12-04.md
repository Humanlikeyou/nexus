# 0082: Round 5, biofeedback as its own session, with sound (Taisun, 2026-12-04)

**Taisun's words (Claude Code chat, 2026-12-04):** "we need to talk about the Neuro feedback and bio feedback. Do you know what those are? I want you to look up online what those are then tell me what's wrong with the settings and designs that we [have]". Then: "The biofeedback that should be similar to Muse. You should have bird sounds and rain or something like that and it should be its own session". Then: "Yes, if you believe that's best. Continue start with the mock ups." Mock-ups 19 (`R5Bio.dc.html`) and 20 (`R5Bio2.dc.html`) were added on the canvas (page "Round 5 · Biofeedback"). Later the same night, with screenshots of mock-ups 15–18, 20 and the 0045 "Neuro: Now" ring: "Start back on these".

**Part A built (this decision):** mock-up 19, and the Breath, Body, resonance-test and summary parts of mock-up 20.
**Part B, not built yet:** mock-up 20's Mind session with sound (rain/birds for neurofeedback, a goal fixed from calibration, the 20-session course, the protocol list cut to what the Muse trains well, gamma and high beta shown as tension). It changes `training.ts`'s adaptive threshold, so it is its own step.

## Signal check first (Taisun's own recordings, read-only)

`eeg_20261113_090940` and `eeg_20261119_080139` (36 min each, PPG and motion recorded):
- Forehead PPG (infrared, 64 Hz), 0.7–3.5 Hz band-pass, peak picking: 35 of 36 minutes had more than 85 % of beat intervals within 20 % of the minute's median. The new `findBeats` gave a usable heart rate in 70 of 71 minutes, matching a SciPy reference within a beat or two (83–89 bpm).
- Heart swing per breath: 10–21 bpm. At slow breathing (6–8.5 a minute) the heart-rate oscillation matched the accelerometer's breathing rate, so the breath signal is real.
- Gyroscope: 1.1 % of samples over 6 deg/s, so stillness reads cleanly.

## What was built

- `neuro/bio/beats.ts`: zero-phase band-pass and beat-to-beat heart rate from the forehead PPG. Not a medical reading, never a source of HRV (that stays with the strap, decision 0061).
- `neuro/bio/engine.ts`: the session as pure steps. One level (0–1) drives the sound; a bird is the reward; every goal is fixed for the session; no signal means the sound holds and nothing is counted.
  - **Heart:** one bird per 10 s at or under the goal.
  - **Breath:** pacer at the resonance rate, 40 % in / 60 % out. A breath is in rhythm when its heart swing reaches the goal (half the best swing from the resonance test, at least 4 bpm; 6 bpm until the test has run). One bird per 3 breaths in rhythm.
  - **Body:** one call per 20 s still (gyroscope).
  - **Resonance test:** 4.5, 5, 5.5, 6, 6.5, 7 breaths a minute, two minutes each, the first 30 s of each settling; the biggest average swing wins. Saved in kv `biofeedback-resonance`.
- `neuro/bio/soundscape.ts`: Web Audio only, no sound files (nothing to license, nothing taken from Muse). Rain, Forest (wind), Ocean (waves), Quiet (soft tone). Birds, gulls and a bell are synthesized. Changes ramp over seconds.
- `neuro/bio/bioStore.ts`: the running session as an external store, so the session and its sound continue if the page is left. It reads the same telemetry (no second connection). The Muse recording is the normal one, started with the protocol "Recording only". The neurofeedback protocol is put back when it stops. The record (mode, soundscape, heart rate first minute → last minute, goal, calm / in-rhythm / still %, birds, note, Muse session id) is saved in kv `biofeedback-sessions`.
- `screens/BioCards.tsx` / `.css`:
  - Start card with Neurofeedback | Biofeedback (both start paths stay on the one card).
  - Heart / Breath / Body, the soundscapes, the length and the volume, "Start N-minute Mode session", and "Preview the soundscape".
  - The live stage for each mode, and How the sound follows you.
  - Find your resonance rate, the Session summary (What helped?, Save, Open recording) and Biofeedback sessions.
- `NeuroScreen.tsx`:
  - Wires the kind picker, the start flow, the live layout and the after-session row (summary first).
  - The generic "Session saved" card is hidden when the biofeedback summary is showing for that recording.
  - The header line in Biofeedback reads "Recovery now · resting heart rate" (mock-up 19).
- `telemetryStore.ts`: heart (PPG) and gyroscope packets also refresh the snapshot, so a heart or motion buffer can never be read stale (before, only EEG packets did).

## Deviations from the mock-ups, and why

- **Heart goal.** Mock-up 19 has a goal "near your resting rate, 56 bpm from your last 7 nights (WHOOP)". Taisun's seated heart rate in his Muse sessions is 80–87 bpm against a night resting rate in the 50s. A goal at the night rate would never pay out a bird. The goal is set once, after the first minute: 5 bpm under where he started, never under the night resting rate. Both numbers are shown, and the dashed line is the goal.
- **Neurofeedback line on the kind picker.** It says "Your brainwaves drive the light and tone" until Part B gives neurofeedback the rain and birds.
- **89 px live heart number** (mock-up 19) is above the φ text scale (34 px). It is a named exception in `test/design/scale.test.ts` (`TYPE_KEEP`, this one file and value), not a looser rule.
- **HRV (strap) "after sync"** in the summary is real wording: HRV exists only after the strap syncs (decision 0061).
- **No invented data:** the resonance card says "Not measured yet" until the test has run, and the charts wait for clean beats.

## Tests

- `neuro/bio/engine.test.ts` (18): beats on synthetic PPG, the Heart goal and birds, held signal, pause, record, the pacer, in-rhythm breaths, Body stillness, the resonance test.
- `test/e2e/neuro-bio.spec.ts` (3 × 2 themes): the start card, a full Heart session on mocked PPG (heart rate, goal after a minute, birds, summary), and the Body and Breath stages.
