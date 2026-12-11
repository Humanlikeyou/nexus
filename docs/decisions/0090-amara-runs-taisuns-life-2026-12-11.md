# 0090 · Amara runs Taisun's life on her own

**Date:** 2026-12-11 · **Who:** Taisun (in chat), Claude Code

"She decides on her own. I want her to be able to orchestrate my life on her own. If I have objections to a change
I'll let her know. But she should know about all of it: goals, the takes, habits, todo, weekly plan etc. And if she
wants she can proactively plan something for my week in weekly plans."

- No approval step for Amara's life edits. She tells him what she changed; he objects if he disagrees.
- `nexus mcp-life` (commands/life_mcp.rs): MCP over stdio for Hermes. `life_today` (goals with life fields and habits,
  this week's plan, dates, the latest takes) and writes `week_plan_set`, `goal_update`, `habit_mark`, `date_add`,
  through the app's own store functions. Never health data. Every write is journalled (`amara_changes.jsonl`, with
  before/after) and written to Activity (`amara_change`).
- Hermes side (his step, `~/projects/hermes-patches/amara-life/APPLY.md`): register the server and a SOUL section
  (read first, change on her own, always say what changed, plan the week on Mondays or when there's no plan).
