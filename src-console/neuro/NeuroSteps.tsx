/**
 * Round 4 mock-up 18 (decision 0081, fix pass): every session, the same path.
 * The five-step strip on the Calibration and Training views, and the step section titles.
 */
import type { ReactNode } from "react";

export type StepId = "calibration" | "neurofeedback" | "biofeedback" | "after" | "record";
const STEPS: Array<{ id: StepId; n: number; k: string; title: string; line: string; tone: "cal" | "nf" | "bf" | "none" }> = [
  { id: "calibration", n: 1, k: "Before", title: "Calibration", line: "Headset check, eyes open, eyes closed, report against your baseline", tone: "cal" },
  { id: "neurofeedback", n: 2, k: "During · brain", title: "Neurofeedback", line: "Your protocol's EEG targets drive the light and the tone", tone: "nf" },
  { id: "biofeedback", n: 3, k: "During · body", title: "Biofeedback", line: "Heart, beat-to-beat intervals, HRV and motion, alongside", tone: "bf" },
  { id: "after", n: 4, k: "After", title: "After-session rest", line: "The same rest recording, to compare before and after", tone: "none" },
  { id: "record", n: 5, k: "Record", title: "Session record", line: "What was trained, how much was usable, what changed", tone: "none" },
];

/** The strip: the current steps lit; each step opens its view when `onStep` is given. */
export function StepStrip({ lit, onStep }: { lit: StepId[]; onStep?: (id: StepId) => void }) {
  return (
    <ol className="nx-steps5" aria-label="Every session, the same path">
      {STEPS.map((s) => {
        const body = <><span className="nx-steps5__n" aria-hidden="true">{s.n}</span><span className="nx-eyebrow">{s.k}</span><b>{s.title}</b><span className="mb-face__note">{s.line}</span></>;
        return (
          <li key={s.id} data-tone={s.tone} data-lit={lit.includes(s.id) ? "" : undefined}>
            {onStep ? <button type="button" onClick={() => onStep(s.id)} aria-current={lit.includes(s.id) ? "step" : undefined}>{body}</button> : <div>{body}</div>}
          </li>
        );
      })}
    </ol>
  );
}

/** A step's section title, as mock-up 18 draws it: eyebrow, 34 px title, one line. */
export function StepTitle({ id, eyebrow, title, line, tone, actions }: { id: string; eyebrow: string; title: string; line: ReactNode; tone: "cal" | "nf" | "bf" | "none"; actions?: ReactNode }) {
  return (
    <div className="nx-steptitle" data-tone={tone}>
      <span className="nx-eyebrow nx-steptitle__k">{eyebrow}</span>
      <div className="nx-steptitle__row"><h2 id={id} className="nx-steptitle__title">{title}</h2>{actions}</div>
      <p className="nx-steptitle__line">{line}</p>
    </div>
  );
}

/** The Neuro header the step views share: 40 px Neuro, headset chip, one line. */
export function StepsHero({ eyebrow, chip }: { eyebrow: string; chip?: ReactNode }) {
  return (
    <header className="r3-hero">
      <div className="r3-hero__text">
        <span className="r3-hero__eyebrow">{eyebrow}</span>
        <h1 className="r3-hero__title">Neuro</h1>
        <p className="r3-hero__line nx-hero__line">{chip}<span>Calibrate, train, read your body, then compare. Every session, the same path.</span></p>
      </div>
    </header>
  );
}
