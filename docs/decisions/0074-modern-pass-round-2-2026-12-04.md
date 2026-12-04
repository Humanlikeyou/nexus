# 0074: Modern UI pass, round 2: six pages, rebuild and reinstall (Taisun, 2026-12-04)

**Taisun's words (Claude Code chat, 2026-12-04):**
- "OK, what other pages need a modern UXUI premium design upgrade give me the mock ups before you make any changes"
- after the Round 2 mock-ups (Home › Today, Agents › Crews, Smart home, Enterprise, Settings › General, Settings › Voice): "Go ahead rebuild and reinstall all"

**What this approves:** building the Round 2 look on those six pages, a local commit on `noop-integration`, then rebuilding the app and installing it in /Applications (the standing "do not install" line is overridden by his words). It overrides `.claude/rules/design-boundary.md` for these six pages.

**Built:** a scoped stylesheet `src-console/styles/modern.css` (only pages marked `data-modern`): rounder cards on the soft glass surface, larger card titles, grouped lists as cards. Plus: Today's recovery as a bar instead of a ring; Enterprise shows "Needs your call" beside "Your ventures"; Smart home devices as tiles, warm sand surface when a device is on; Voice's live area as one card.

**Kept as they are:** Amara's take and Today's one thing (decision 0073), nav labels, the shell, 40px headlines, tokens, the sand lens and the Voice lens, every feature once. Fitness, Neuro and Life were not in this round (recent approved designs; Life is being edited by another worker).
