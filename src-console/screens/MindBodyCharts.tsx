import { type MetricReading } from "../lib/mindBodyDeep";

/** How far today sits from his usual, drawn from a centre line. */
export function DeltaBar({ reading }: { reading: MetricReading }) {
  const { z } = reading;
  if (z === null) return <span className="mb-delta" aria-hidden="true" />;
  const reach = Math.min(Math.abs(z), 2.5) / 2.5 * 50;
  return (
    <span className="mb-delta" aria-hidden="true">
      <i className="mb-delta__fill" data-side={z >= 0 ? "right" : "left"} style={{ width: `${reach}%` }} />
    </span>
  );
}
