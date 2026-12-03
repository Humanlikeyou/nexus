// Settings › Health data › Other heart-rate monitors (NOOP #23, decision 0072). Find, connect, disconnect and
// forget one standard Bluetooth heart-rate sensor. Every Bluetooth step starts from a button here; Amara only
// reads the sensor, and the WHOOP strap is never listed.
import { useEffect, useState } from "react";
import { HeartPulse } from "lucide-react";
import { commands as bound } from "../bindings.gen";
import type { HrSensorAction, HrSensorStatus_Serialize } from "../bindings.gen";
import { friendlyError } from "../lib/friendlyError";
import { Button, InsetGroup, ListRow } from "../ui";
import { DeviceCard } from "./DeviceCard";
import { HR_SENSOR_FOOTER, SENSOR_POLL_MS, liveBpm, sensorActive, sensorFacts, sensorLine, sensorStatus, signalLabel } from "./hrSensorModel";

const nowS = () => Date.now() / 1000;

export function HeartRateSensorGroup({ now = nowS }: { now?: () => number }) {
  const [s, setS] = useState<HrSensorStatus_Serialize | null>(null);
  const [busy, setBusy] = useState<HrSensorAction["kind"] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    let on = true;
    void Promise.resolve().then(() => bound.hrSensor({ kind: "status" })).then((r) => { if (on && r) setS(r); }, () => undefined);
    return () => { on = false; };
  }, []);
  const active = sensorActive(s);
  useEffect(() => {
    if (!active) return;
    let on = true;
    const t = window.setInterval(() => { void bound.hrSensor({ kind: "status" }).then((r) => { if (on && r) setS(r); }, () => undefined); }, SENSOR_POLL_MS);
    return () => { on = false; window.clearInterval(t); };
  }, [active]);

  const run = async (action: HrSensorAction) => {
    setBusy(action.kind); setMsg(null);
    try {
      const r = await bound.hrSensor(action);
      if (r) setS(r);
    } catch (e) {
      setMsg(friendlyError(e, "Amara couldn't reach the sensor. Check Bluetooth is on and the sensor is close, then try again.", `hr sensor ${action.kind}`));
    } finally { setBusy(null); }
  };

  const saved = s?.saved ?? null;
  const live = s?.state === "live";
  const connecting = s?.state === "connecting";
  const found = (s?.found ?? []).filter((f) => !(live && f.id === saved?.id));

  const bpm = liveBpm(s, now());
  const rr = s?.rrMs ?? [];
  const pill = sensorStatus(s);
  return (
    <DeviceCard id="device-hr" icon={HeartPulse} name={saved?.name ?? "Heart-rate monitor"} kind="Standard Bluetooth · read only" status={pill.label} tone={pill.tone}
      figures={[
        { label: "Heart rate", value: bpm != null ? `${bpm} bpm` : "—" },
        { label: "Battery", value: live && s?.batteryPct != null ? `${s.batteryPct}%` : "—" },
        { label: "Beat to beat", value: live && rr.length ? `${rr[rr.length - 1]} ms` : "—" },
      ]}>
      <InsetGroup footer={HR_SENSOR_FOOTER}>
        {saved ? (
          <ListRow
            title={saved.name}
            subtitle={sensorLine(s, now())}
            accessory={live || connecting
              ? <Button size="small" loading={busy === "disconnect"} onClick={() => { void run({ kind: "disconnect" }); }}>Disconnect</Button>
              : <Button size="small" variant="primary" loading={busy === "connect"} onClick={() => { void run({ kind: "connect", id: saved.id }); }}>Connect</Button>}
          />
        ) : <ListRow title="Sensor" subtitle={sensorLine(s, now())} />}
        {sensorFacts(s).filter((f) => f.label !== "Battery" && f.label !== "Beat to beat").map((f) => <ListRow key={f.label} title={f.label} value={f.value} />)}
        <ListRow
          title={saved ? "Use a different sensor" : "Find a sensor"}
          subtitle="Looks for about 12 seconds"
          accessory={<Button size="small" loading={busy === "find" || s?.state === "scanning"} onClick={() => { void run({ kind: "find" }); }}>Find</Button>}
        />
        {saved && !live && !connecting && (
          <ListRow title="Forget this sensor" subtitle="Its kept readings stay in the health store" accessory={<Button size="small" variant="destructive" loading={busy === "forget"} onClick={() => { void run({ kind: "forget" }); }}>Forget</Button>} />
        )}
      </InsetGroup>
      {found.length > 0 && (
        <InsetGroup title="Sensors nearby">
          {found.map((f) => (
            <ListRow key={f.id} title={f.name} subtitle={signalLabel(f.rssi)}
              accessory={<Button size="small" loading={busy === "connect"} disabled={connecting} onClick={() => { void run({ kind: "connect", id: f.id }); }}>Connect</Button>} />
          ))}
        </InsetGroup>
      )}
      {(msg || (s?.state !== "error" && s?.reason)) && <p role="status" className="settings__save-state">{msg ?? s?.reason}</p>}
    </DeviceCard>
  );
}
