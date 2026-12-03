// Settings › Health data › Devices (modern pass, decision 0073): one card per device, the same shape for the WHOOP
// strap and the heart-rate monitor. Icon, name, what it is, a status pill, up to three figures, then the device's
// own controls. Presentational only; each device keeps its own data and buttons.
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import "./deviceCard.css";

export type DeviceTone = "ok" | "wait" | "off";
export type DeviceFigure = { label: string; value: string };

export function DeviceCard({ id, icon: Icon, name, kind, status, tone, figures, children }: { id: string; icon: LucideIcon; name: string; kind: string; status: string; tone: DeviceTone; figures: DeviceFigure[]; children?: ReactNode }) {
  return (
    <section className="device-card" aria-labelledby={`${id}-name`} data-tone={tone}>
      <header className="device-card__head">
        <span className="device-card__icon" aria-hidden="true"><Icon size={20} strokeWidth={1.7} /></span>
        <div className="device-card__title">
          <h3 id={`${id}-name`}>{name}</h3>
          <span className="device-card__kind">{kind}</span>
        </div>
        <span className="device-card__status">{status}</span>
      </header>
      {figures.length > 0 && (
        <dl className="device-card__figures">
          {figures.map((f) => <div key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}
        </dl>
      )}
      {children}
    </section>
  );
}
