import { useSyncExternalStore } from "react";
import { SandSettingsGroup } from "../sandLens/SandSettingsGroup";
import { liveVersion, subscribeLive } from "../standalone/liveAdapter";
import { Info, RefreshCw } from "lucide-react";
import type { ThemePreference } from "../design/useAppearance";
import { APP_NAME, APP_VERSION } from "../app/version";
import { dateTime, humanize } from "../lib/format";
import { AllowClaudeGroup } from "../settings/AllowClaude";
import { StartupGroup } from "../settings/OpenAtLogin";
import { SlapSoundGroup } from "../settings/SlapSound";
import { HomeAssistantSettingsGroup } from "../settings/HomeAssistantSettingsGroup";
import { HealthDataView } from "../settings/HealthDataView";
import type { MuseDevice, SystemSnapshot } from "../types";
import { Button, InsetGroup, ListRow, More, PageHero, SegmentedControl, Toggle, Wordmark } from "../ui";
import { DevicesGroup } from "./DevicesScreen";
import type { MuseOperation } from "./muse";
import { nextIn, nextRuns, useSchedulerStatus } from "./TerranceScreen";
import { INITIAL_SNAPSHOT } from "../bridge";
import { useNow } from "../shell/useNow";
import { standaloneAdapter, type StandaloneAdapter } from "../standalone/adapters";
import { ServicesView } from "../standalone/ServicesView";
import { NotificationsView } from "../standalone/NotificationsView";
import { TelegramCheckins } from "../settings/TelegramCheckins";
import { TelegramTodoReminders } from "../settings/TelegramTodoReminders";
import { BackupView } from "../standalone/BackupView";
import { UpdatesSection } from "../standalone/UpdatesSection";
import { VoiceField } from "./VoiceScreen";
import { MemorySection } from "../personal/PageViews";
import { personalAdapter } from "../personal/adapters";
import { ActionsAndSkills } from "../settings/ExecutionView";
import "../ui/PanelKit.css";
import "../standalone/standalone.css";
import "./SettingsScreen.css";
import { settingsTab } from "../app/settingsTabs";
export { SETTINGS_TABS, settingsTab } from "../app/settingsTabs";

export type SettingsFieldProps = {
  data: SystemSnapshot;
  theme: ThemePreference;
  setTheme: (theme: ThemePreference) => void;
  reduceMotion: boolean;
  setReduceMotion: (value: boolean) => void;
  devices?: MuseDevice[];
  operation?: MuseOperation;
  error?: string | null;
  onScan?: () => void;
  onConnect?: (device: MuseDevice) => void;
  onDisconnect?: () => void;
  onRetry?: () => void;
  /** design-1111s: Settings tab (General · Services · Devices · Notifications · Backup · Voice · Memory). */
  view?: string;
  onRunSetup?: () => void;
  /** decision 0042: after Home Assistant is saved or tested, continue to Smart home. */
  onOpenSmartHome?: () => void;
  adapter?: StandaloneAdapter;
  /** Open another Settings tab (Devices links to Health data). */
  onOpenView?: (view: string) => void;
};

const noop = () => {};

/** About header (Shell › Wordmark: 32px-cap drawn AMARA, "Version {v}" 12px below). Accessible name "Amara OS". */
export function AboutHeader() {
  return (
    <div className="about" id="about">
      <Wordmark size="about" label={APP_NAME} />
      <p className="about__version">{APP_NAME} · Version {APP_VERSION}</p>
    </div>
  );
}

/** Settings (screen-specs §11, design-1111s tabs). Changes apply immediately. */
export function SettingsField(props: SettingsFieldProps) {
  const { data, devices = [], operation = null, error = null, onScan = noop, onConnect = noop, onDisconnect = noop, onRetry, view, adapter = standaloneAdapter() } = props;
  useSyncExternalStore(subscribeLive, liveVersion); // re-render when the live secrets / key file status loads
  const tab = settingsTab(view);
  if (tab === "services") return <div className="page-inset cc-page settings-tab" data-tab="services"><ServicesView adapter={adapter} /></div>;
  if (tab === "notifications") return <div className="page-inset cc-page settings-tab" data-tab="notifications"><NotificationsView adapter={adapter} /></div>;
  if (tab === "backup") return <div className="page-inset cc-page settings-tab" data-tab="backup" id="backup"><BackupView adapter={adapter} /></div>;
  if (tab === "voice") return <div className="settings-tab settings-tab--plain" data-tab="voice" id="voice"><VoiceField /></div>;
  // Execution-integrity completion (Taisun's prompt, 2026-11-27): action history and skill review.
  if (tab === "actions") return <div className="page-inset cc-page settings-tab pk-host" data-tab="actions" id="actions"><ActionsAndSkills /></div>;
  if (tab === "memory") return <div className="page-inset cc-page settings-tab" data-tab="memory" id="memory"><MemorySection adapter={personalAdapter()} /></div>;
  if (tab === "health-data") return <div className="page-inset cc-page settings-tab" data-tab="health-data" id="health-data"><HealthDataView adapter={adapter} data={data} /></div>;
  if (tab === "devices") return (
    <div className="page-inset cc-page settings-tab pk-host sa-page" data-tab="devices">
      <PageHero title="Devices" statement="Strap, headband and home" />
      {/* design-1202 round 4 (Taisun's pick 4a): one WHOOP row, in Devices. Pairing, sync, the store, imports and the
          WHOOP connection paths live once, in Settings › Health data. */}
      <DevicesGroup data={data} devices={devices} operation={operation} error={error} onScan={onScan} onConnect={onConnect} onDisconnect={onDisconnect} onRetry={onRetry}
        onOpenHealthData={props.onOpenView ? () => props.onOpenView?.("health-data") : undefined} />
      <HomeAssistantSettingsGroup onOpenSmartHome={props.onOpenSmartHome} />
    </div>
  );
  return <GeneralTab {...props} adapter={adapter} />;
}

/** Settings › General: appearance, updates, startup, then diagnostics one step away. */
function GeneralTab({ data, theme, setTheme, reduceMotion, setReduceMotion, onRetry, onRunSetup, adapter }: SettingsFieldProps & { adapter: StandaloneAdapter }) {
  const scheduler = useSchedulerStatus();
  const now = useNow(30_000).getTime();
  const next = nextRuns(scheduler).consolidation;
  const loaded = data.refreshedAt !== INITIAL_SNAPSHOT.refreshedAt;
  const down = (command: string) => data.unavailableSources.some((s) => s.command === command);
  const diag = (value: string, command?: string) => (!loaded ? "—" : command && down(command) ? "Unavailable" : value);
  const h = data.hermes;
  return (
    <div className="settings" data-modern="">
      <PageHero title="Settings" statement={!loaded || data.unavailableSources.length === 0 ? "All running" : `${data.unavailableSources.length} source${data.unavailableSources.length === 1 ? "" : "s"} unavailable`} />
      {/* Modern pass (decision 0075): the three things worth knowing at a glance, as tiles. */}
      <ul className="cc-strip settings__glance" aria-label="Status at a glance">
        <li className="cc-tile"><span className="cc-tile__k">Amara</span><span className="cc-tile__v">{diag(h.status === "online" ? "Online" : humanize(h.status), "get_terrence_runtime_health")}</span><span className="cc-tile__s">{loaded ? h.runtime : "Checking…"}</span></li>
        <li className="cc-tile"><span className="cc-tile__k">Background jobs</span><span className="cc-tile__v">{scheduler.running ? "Running" : "Stopped"}</span><span className="cc-tile__s">{scheduler.running && next != null ? `Next consolidation ${nextIn(next, now)}` : "Daily summary, tidy-up, rituals"}</span></li>
        <li className="cc-tile"><span className="cc-tile__k">Sources</span><span className="cc-tile__v">{!loaded ? "—" : data.unavailableSources.length === 0 ? "All connected" : `${data.unavailableSources.length} unavailable`}</span><span className="cc-tile__s">Health, Muse, gateway and the rest</span></li>
      </ul>

      <InsetGroup title="Appearance">
        <ListRow title="Theme" accessory={<SegmentedControl label="Appearance" size="small" value={theme} onChange={setTheme} options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />} />
        <ListRow title="Reduce motion" subtitle="Minimizes transitions and live animation." accessory={<Toggle aria-label="Reduce motion" checked={reduceMotion} onCheckedChange={setReduceMotion} />} />
      </InsetGroup>

      <SandSettingsGroup />

      {/* Modern pass (decision 0076, mock-up 9): Allow Claude in plain view (after Appearance and the Home lens, design-1118b), not behind "Connections and diagnostics". */}
      <AllowClaudeGroup />

      <UpdatesSection adapter={adapter} />

      <StartupGroup onRunSetup={onRunSetup} />

      {/* Taisun 2026-12-11: the slap sound (spank) on/off, in the existing InsetGroup/ListRow/Toggle pattern. */}
      <SlapSoundGroup />

      <TelegramCheckins />
      <TelegramTodoReminders />

      <More label="Connections and diagnostics" id="settings-more">
      <InsetGroup title="General">
        <ListRow title="Refresh" value="Every 15 seconds" />
        <ListRow title="Data" value="Stored on this Mac" />
        <ListRow title="Background jobs" value={scheduler.running ? "Running" : "Stopped"}
          subtitle={scheduler.running && next != null ? `Next consolidation ${nextIn(next, now)}` : undefined} />
      </InsetGroup>


      <AboutHeader />
      <InsetGroup title="About & Diagnostics" footer="For troubleshooting.">
        <ListRow icon={Info} title="Application" value={`${APP_NAME} ${APP_VERSION}`} />
        <ListRow title="Assistant" subtitle={loaded ? `Hermes Agent · ${h.runtime} · ${h.model}` : undefined} value="Amara" />
        <ListRow title="Gateway" value={diag(h.gatewayRunning ? "Running" : "Offline", "get_terrence_runtime_health")} />
        <ListRow title="Muse" value={diag(data.muse.streaming ? "Streaming" : data.muse.connected ? "Connected" : "Disconnected", "get_muse_state")} />
        <ListRow title="Health sync" value={diag(humanize(data.noop.status), "get_noop_health_snapshot")} />
        <ListRow title="Unavailable sources" value={diag(data.unavailableSources.length ? data.unavailableSources.map((s) => s.label).join(", ") : "None")} />
        <ListRow title="Last refresh" value={diag(dateTime(data.refreshedAt))} />
      </InsetGroup>
      {loaded && data.unavailableSources.length > 0 && onRetry && (
        <div><Button variant="secondary" size="small" icon={RefreshCw} onClick={onRetry}>Retry</Button></div>
      )}
      </More>
    </div>
  );
}
