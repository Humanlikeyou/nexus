import { Card, Figure, Figures } from "../ui";
import { useLoad } from "./noopData";
import { loadLucid } from "./noopMore";
import { PanelState } from "./PanelState";

const night = (ts: number | null) => (ts == null ? "Unknown night" : new Date(ts * 1000).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }));

/** Fitness › Lucid (NOOP Lucid Dream Mode): cues, REM episodes and arousals per night from the Lucid log. */
export function LucidPanel() {
  const [load, retry] = useLoad(loadLucid, "lucid");
  const s = load.state === "live" ? load.value : null;
  return (
    <div className="fx" data-tab="lucid">
      <Card title="Lucid dreaming">
        {!s && <PanelState load={load} what="Lucid dream nights" emptyHint="Nights with Lucid Dream Mode on show up here: cues sent, REM episodes and wake-ups." onRetry={retry} />}
        {s && (
          <>
            <Figures className="fx-figures">
              <Figure label="Nights" value={s.nights.length} />
              <Figure label="Cues sent" value={s.cuesSent} />
              <Figure label="Cue tests" value={s.testsSent} />
            </Figures>
            <ul className="fx-list" aria-label="Lucid nights">
              {s.nights.map((n) => (
                <li key={n.sessionId} className="fx-item">
                  <div className="fx-item__head">
                    <h3 className="fx-item__title">{night(n.sleepOnset)}</h3>
                    <span className="fx-item__when">{n.cues} {n.cues === 1 ? "cue" : "cues"}</span>
                  </div>
                  <p className="fx-item__facts">{n.remEpisodes} REM {n.remEpisodes === 1 ? "episode" : "episodes"} · {n.arousals} probable wake-ups</p>
                  {n.lastStopReason && <p className="fx-muted">Stopped: {n.lastStopReason}</p>}
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
    </div>
  );
}
