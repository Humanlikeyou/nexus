# 0075: Modern pass, bolder: the left-out Round 2 pieces, reinstall (Taisun, 2026-12-04)

**Taisun's words (Claude Code chat, 2026-12-04):** after opening the 0b53dde build, "I litter don't see any change." then "Reinstall with all the new design changes".

**What this approves:** building the Round 2 mock-up pieces that 0074 left out, making the modern surfaces more visible, and reinstalling. Local commit on `noop-integration`.

**Built:**
- Stronger card surface on data-modern pages (brighter top, visible border, soft lift).
- At-a-glance tiles as cards: Crews health (existing strip, restyled), Settings › General (new: Amara, background jobs, sources), Enterprise (new: needs your call, your ventures; trading stays one line, decision 0045 item 8).
- Crews: New run as a card beside Runs, no longer folded away at the bottom.
- Home › Today › To-dos: the add form as one filled bar.

**Still kept by his locks (not lifted):** Amara's take and Today's one thing, the Fitness sleep card and Today's summary row, the shell and Home's six buttons, the sand lens. So the Round 1 Today bento and Home glance tiles stay unbuilt.

**Test fix:** the 0b53dde CSS checks read `modern.css?raw`, which is empty under vitest, so they passed without checking anything. They now read the file from disk (`test/design/modern.test.ts`).
