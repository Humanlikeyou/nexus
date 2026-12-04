# 0079: Round 3 mock-up 12 built: Mind–Body › Overview (Taisun, 2026-12-04)

**Taisun's words (Claude Code chat, 2026-12-04):** "Approved, build Life first" (the Round 3 mock-ups, decision 0078), then after Life: "OK, good job. You can start on the mind-body design."

**Built (mock-up 12, `src-console/screens/MindBodyScreen.tsx`, `MindBodyTiles.tsx`, `MindBodyScreen.css`):**
- Header as on Life: "Mind–Body · Overview" eyebrow, the 40 px "Mind–Body", the readiness sentence and the reading line. Mind–Body's own tab bar (one bar) sits beside it from 1600 px, above it below that.
- Amara's take: unchanged, same spot (under the header).
- Readiness band, on the page (no card): Recovery as one hero tile (number, readiness chip, a bar with your usual range shaded), then HRV, resting heart rate and breathing as three stat columns with the change from usual and the last 14 days drawn over the usual band. Breathing comes from the day rows (respRateBpm). The band shows only for a current reading; an old reading is never scored. It replaces the "What's driving today" list; the driver sentence stays under it.
- The 0045 charts (decision 0077) are unchanged and now sit in cards: Sleep and Training load on the left with Trends against your usual beside both (their lengths balance), then Also that day | Week and month, and Focus drivers | Session body context. One column under 1180 px.
- Mind–Body uses Life's wider column (up to 1330 px) on all five tabs (Overview, Fitness, Neuro, Neuro history, Patterns), so its edge is the same on every tab. Fitness's locked sleep card is unchanged; only its column is wider.
- Entrance motion on every Mind–Body tab, as on Life: header, take, tiles and cards fade in and slide up 21 px, 0.52–0.8 s, staggered; off under reduced motion.

**Differences from the mock-up, on purpose:** big numbers use the type-scale sizes (34 px stats, the 40 px headline size for Recovery), not 89/44 px; the Trends card keeps the approved full charts (mock-up 12 drew sparklines but said the 0045 charts stay); Training load keeps its 3D chart and dial.

**Tests updated on purpose (design changed):** mind-body.spec data state (cards and band, no "driving today" list), chart-alignment Mind–Body (cards share their column's edges, plots stay inside their card), navigation edge (Mind–Body tabs share their own edge), polish-1203 headline size (the r3 title).
