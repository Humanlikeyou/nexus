# 0088 · Dec 10 fixes: one Sync, Life tabs, plan suggestions, Neuro fit check, back electrode, deeper Stress

**Date:** 2026-12-10 · **Who:** Taisun (request and design OK), Claude Code (implementation)

## Taisun's words

- "the page is glitch when I click from life page to the mind-body page"
- "when I scrub through the brain wave session [in Neuro history] it glitches"
- "on the life page most of the tabs at the top have a lot of text overlapping with each other"
- "on the life page there are two things greyed out on the plan this week. How do I plan this week?"
- "on my goals page I have two goals that have not been planned out … The goal route is empty."
- "the refresh icon at the top right of the page is that thing actually working and can you combine that with the
  sync icon that's on the Fitness page just position it in a better spot"
- "The stress page can be a little bit more advanced." / "It just looks too simplistic. I'll leave that up to you."
- "those dots [on Neuro] didn't do anything" · "the drop-down menu to connect the headset … still says it's
  connected" · "the back electrode should automatically be off unless I specifically turn it on"
- Design: "Just go ahead as long as you're using … modern premium design skills." This is his OK for the UI changes
  below, past the design boundary (`.claude/rules/design-boundary.md`), for these items only.

## Decisions

1. **One Sync button** replaces the toolbar's refresh arrow and the strap dial in Fitness's tab bar. It shows the
   strap's battery dial and "Synced Nm ago"; a click reloads the app's data, fires every page's reload event and
   pulls the strap's newest readings (`whoop_strap syncNow` when Amara holds the strap, `whoop_today_tail` when NOOP
   does). The NOOP catch-up loop moved with it, so it now runs on every page.
2. **Snapshot loads can't hang the app.** Each source has 15 s; a slower one keeps its last value (or counts as
   unavailable). Loads are single-flight with one queued follow-up, so a read after a change is always fresh.
   Chat no longer waits for the reload before clearing "Thinking…" (it stuck for 472 s on Dec 10).
3. **Life tabs keep their own row** at every width (≥1600 px used to pull them into the title row, over long titles
   and Briefings' first card).
4. **Plan suggestions get a +.** A goal's next action or a task in "This week's plan" was a dim, untickable circle;
   its + now adds it to the week's plan (with its goal), where it ticks.
5. **Route planning skips deleted goals.** `plan_run` only counts roadmaps whose goal exists; 11 roadmaps of deleted
   goals had taken all 5 nightly slots, so the two real goals were never drafted.
6. **Mind–Body doesn't redraw after landing** (same data keeps the same object), its sleep night is cached, and its
   data is warmed when its code loads.
7. **Neuro history replay keeps the last frame** while the next stretch loads (dimmed), and the lanes follow the
   slider deferred.
8. **Neuro fit check:** with Neuro open, the headset connected and no session, the app streams (no recording is
   opened, nothing is written) so the five sensor dots show real contact. A session stops it and starts its own
   stream. Connect/Disconnect update the header at once; the headset menu closes after a pick, outside click or Esc.
9. **Back electrode switch** (Session settings › Back electrode), off by default (`neuro.back_electrode` kv,
   "1" = on). It replaces the code lock `AUX_PROVEN` for the Neuro page: AUX streaming, the Back dot and the Back
   lane follow his switch only. `AUX_PROVEN` stays `false` in `training.ts` for everything else.
10. **Deeper Stress page:** today's high-stress stretches (start–end, peak, heart rate, minutes back to calm), the
    calm/some/high balance, the last seven days against his usual with a trend, and a 7-day × 24-hour rhythm. From
    NOOP's own stress scores (`whoop_stress` per day, read-only, past days cached).

## Outside the repo (Taisun's OK in chat, these two steps only)

- Lid guard patch applied (`~/projects/hermes-patches/bluetooth-lid-guard`, backup `bluetooth-lid-guard.sh.before-amara`).
- Amara Router `fast_num_ctx` and `deep_num_ctx` set to 65536 (backup `config.toml.before-ctx-65536`), router restarted.
- Lid-awake on battery: script written (`~/projects/hermes-patches/lid-awake/`); installing it needs sudo, so it is his step.
