# 0080: Round 3 mock-up 14 built: Mind–Body › Neuro (Taisun, 2026-12-04)

**Taisun's words (Claude Code chat, 2026-12-04, evening):** "I want you to finish up the mind and body and make sure everything is wired up and all of the data is coming in properly like it should."
Asked how to build mock-up 14 when it leaves out today's Neuro sections, he picked **"Mockup exactly + keep (Recommended)"**: cards exactly as mock-up 14 from real data; the Muse journey (rings), Hemi-Sync and Neuro trends stay one click away under the cards; the guided session (fit → baseline → training → summary) still runs after Start.
Asked about the mock-up's sample session types, he picked **"Real goals + lengths (Recommended)"**: Settle / Go deep / Sharpen focus / Open up ideas / Just record, with lengths from the protocol's own range.

**Built (`src-console/screens/NeuroCards.tsx`, `NeuroCards.css`, `NeuroScreen.tsx`):**
- Header as on Overview: "Mind–Body · Neuro" eyebrow, the 40 px "Neuro", headset status chip and "Recovery now N%". Mind–Body's own tab bar sits beside it from 1600 px.
- Amara's take: unchanged, same spot.
- Start a session (8 of 12 columns): four sensor tiles (live fit while a session is fitting; otherwise contact from the last session's recording, labelled "From your last session"; with neither, "Read at start"), What for (the real goals), How long (protocol default −5 / default / +10 min inside 5–60, plus a saved length; saved to the protocol's settings, a bell, never an automatic stop; "Until you stop it" for Just record), the big Start button ("Start 10-minute Settle", "Start recording", or Find Muse with the nearby list when no headset), and Disconnect / Calibrate / Training under it.
- Last session (4 columns): time in target as the big number when the session trained, else its calm (labelled "recording"); calm minute by minute from the recording's series; "Settled by minute N" (first minute at 80 % of the session's best); Open recording.
- Band powers (7 columns): five bars from live telemetry only (a dash and "Not streaming" otherwise, never 0 %); the band the chosen goal trains is highlighted.
- Recent sessions (5 columns): four rows, Training/Recording · minutes, a bar (time in target for training, calm for recordings), each row opens its recording; "Neuro history ›".
- Under the cards: "Show your Muse journey" (the 0045 rings), "Show Hemi-Sync" (open while a session runs), "Show Neuro trends". These stay mounted when folded, so a running Hemi-Sync track is never restarted.
- A running, saving or just-finished session keeps today's guided screens, live readings and the session list with its summary panel.

**Differences from the mock-up, on purpose:** big number at the 40 px headline size (type scale, decision 0042), not 89 px; no headset battery (the Muse bridge doesn't report one); no protocol name per recent session (the session list doesn't carry it); no shaded target zone on the band bars (the target threshold exists only after a session's calibration).

**Wiring fix found on the way:** `samplesFromIpc` dropped each recording's per-sensor contact, so nothing could show it; it now keeps it.

**Tests updated on purpose (design changed):** NeuroScreen and NeuroMindBodyFlows unit tests (Start card, real goals, recent-session card, last session); e2e neuro-flow (Session type group, Start label), neuro-3d-ring and neuro-hemisync (open their fold first), recordings live signal (Start label). New: `NeuroCards.test.tsx`.

**Note:** `.claude/rules/design-boundary.md` keeps Claude Code out of design work; this build follows Taisun's direct request and his choices above, as 0078 and 0079 did.

## Amendment: the ring design on the page (Taisun, 2026-12-04, evening)

**Taisun's words:** "Don't forget to put in the ring design. I think you can find it from the last saved session."

- "Brainwave rings" card, full width under the four mock-up cards: the 0045 Neuro rings (the same `NeuroBrainRing` and `NeuroLiveRing` the Muse journey uses): the last session's 3D band ring against his usual band ranges, and the live "Now" ring (lights while Muse streams; "Shows while Muse is connected" otherwise). Without 3D graphics or band data it says so in words.
- "Show your Muse journey" now mounts only when opened, so the journey's own copy of the rings never runs hidden behind the card. The journey keeps focus / calm / duration against usual, that day's body numbers and the session chips.
- neuro-3d-ring e2e is back to finding the ring on the page without opening anything.
