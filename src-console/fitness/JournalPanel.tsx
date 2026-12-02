import { useState } from "react";
import { Card, Figure, Figures, Meter, SegmentedControl } from "../ui";
import { useLoad } from "./noopData";
import { journalHabits, loadJournal } from "./noopMore";
import { PanelState } from "./PanelState";
import { WhatMovesYouCard } from "./MorePages";

const RANGE = [{ value: "30", label: "Month" }, { value: "90", label: "3 months" }, { value: "365", label: "Year" }] as const;
type Range = (typeof RANGE)[number]["value"];

/** Fitness › Journal (NOOP Insights/journal): every daily question, how often it was a yes, with a bar each. */
export function JournalPanel() {
  const [range, setRange] = useState<Range>("90");
  const [load, retry] = useLoad(() => loadJournal(Number(range)), `journal-${range}`);
  const rows = load.state === "live" ? load.value : [];
  const habits = journalHabits(rows);
  const days = new Set(rows.map((r) => r.day)).size;
  return (
    <div className="fx" data-tab="journal">
      <Card title="Journal" accessory={<SegmentedControl label="Journal range" size="small" value={range} options={RANGE} onChange={setRange} />}>
        {rows.length === 0 && <PanelState load={load} what="journal entries" emptyHint="Answers you log in the journal show up here." onRetry={retry} />}
        {rows.length > 0 && (
          <>
            <Figures className="fx-figures">
              <Figure label="Days logged" value={days} />
              <Figure label="Questions" value={habits.length} />
              <Figure label="Answers" value={rows.length} />
            </Figures>
            <ul className="fx-list" aria-label="Journal questions">
              {habits.map((h) => (
                <li key={h.question} className="fx-item">
                  <div className="fx-item__head">
                    <h3 className="fx-item__title">{h.question}</h3>
                    <span className="fx-item__when">{h.yes} of {h.days} days{h.avg != null ? ` · avg ${h.avg.toFixed(1)}` : ""}</span>
                  </div>
                  <Meter size="sm" label={`${h.question}: yes on ${h.yes} of ${h.days} days`} segments={[{ label: "Yes", value: h.yes, color: "var(--fx-zone-3)" }, { label: "No", value: h.days - h.yes, color: "var(--fx-track, var(--surface-2))" }]} format={(v) => `${v} days`} />
                  {h.lastNote && <p className="fx-item__facts">Latest note: {h.lastNote}</p>}
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
      <WhatMovesYouCard />
    </div>
  );
}
