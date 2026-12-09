# Third-party notices: Neuro (Feedback, signal quality, Muse 2 Classic)

Amara OS's Neuro screen uses material from the projects below. Each licence was checked against the project's
own LICENSE file on 2026-12-09 (Asia/Tokyo); a copy of each ships next to this file. Rule: only MIT, Apache-2.0
or BSD code is ported, with attribution in the file header; a project with no licence gives ideas only.
Apache-2.0 §4: the licence copy is here, the files we changed say so in their headers, notices are kept.

| Project | Licence | Commit | What we use | Our files |
|---|---|---|---|---|
| eugenehp/muse-rs | Apache-2.0, Copyright 2026, Eugene Hauptmann (`LICENSE-muse-rs`) | 36f4f75 | Muse Classic start plan (`h → s → preset → d`, presets `p20` / `p50` / `p21`), control-reply assembly, telemetry (battery) decoder. Translated to our crate, std only; tests added. The preset table and command order are the author's hardware findings and have **not** been re-measured by us. | `src-tauri/src/commands/muse_classic.rs` |
| writer-in-fancy-pants/meditations | Apache-2.0 (stock text; the copyright line was never filled in, so no named holder) (`LICENSE-meditations`) | 508f729 | Protocol definitions and scoring formulas, the adaptive-threshold idea. Python → TypeScript; the alpha/theta state machine fixed; clinical wording dropped; unvalidated protocols tagged experimental, the two optical ones blocked (never shown). | `src-console/neuro/adopt/neuroProtocols.ts` |
| fooof-tools/fooof (specparam) | Apache-2.0, Copyright 2017 Voytek Lab (`LICENSE-fooof`) | d2cdf02 | The spectral-parameterisation algorithm, re-implemented in TypeScript (fixed aperiodic mode, alpha peak only, SNR gating). Real fooof 1.1.0 fits are used as test expectations. | `src-console/neuro/adopt/fooofLite.ts`, `src-console/neuro/adopt/testkit/fooofRef.ts` |
| ruvnet/ruv-neural | MIT, Copyright (c) 2024 rUv (`LICENSE-ruv-neural`) | 1cd66b0 | The shape of the frequency-domain HRV band-power calculation (`ruv-neural-biosense/src/hrv.rs`), corrected to a real PSD in ms². Everything else in the file is ours. | `src-console/neuro/bio/biosense.ts` |

Cite fooof wherever the individual alpha frequency it finds is shown: Donoghue T, Haller M, Peterson EJ, et al.
Parameterizing neural power spectra into periodic and aperiodic components. Nature Neuroscience 23, 1655–1665 (2020).
doi:10.1038/s41593-020-00744-x.

## Not used, or ideas only

- **Tone.js** (MIT): not used. The Feedback soundscape is plain Web Audio, with no new dependency.
- **neuroscope** (blink/jaw detector): no licence file, so all rights reserved. Nothing was copied; only the general,
  standard EEG idea (frontal blink deflection, EMG band power for jaw) informed `src-console/neuro/adopt/artifactDetect.ts`,
  which is original work.
- **Birdsong**: the birds in the soundscape are synthesised chirps (`src-console/neuro/bio/soundscape.ts`). No recordings
  are bundled, so no CC0 or other audio licence applies.
