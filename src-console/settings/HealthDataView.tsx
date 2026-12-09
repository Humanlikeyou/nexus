import type { ReactNode } from "react";
import { More, PageHero } from "../ui";
import type { SystemSnapshot } from "../types";
import type { StandaloneAdapter } from "../standalone/adapters";
import { WhoopPanel } from "../standalone/WhoopPanel";
import { AutomationsCard, FusedCard } from "../fitness/ComparePanel";
import { FusedDayCard, SettingsCard, TestCentreCard } from "../fitness/MorePages";
import { LucidSettingsCard } from "../fitness/Lucid";
import { BuildCard, ImportsCard, LimitsCard, ScoringGuideCard, StrapControlsCard, useStrapOn } from "../fitness/NoopPages";
import { StorageCard, TakeoverStepper } from "../fitness/HealthRound2";
import { StrapPanel } from "../fitness/StrapPanel";
import { RawDataCard } from "../fitness/RawDataCard";
import { NoopSettingsGroup } from "./NoopSettingsGroup";
import { NoopTakeoverGroup } from "./NoopTakeoverGroup";
import { HeartRateSensorGroup } from "./HeartRateSensorGroup";
import { HealthDataScene, HpPage, StrapOnlyPreview } from "../fitness/Round3";
import "../fitness/fitness.css";

function Group({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <section className="hx-group" aria-labelledby={id}><h2 id={id} className="hx-group__title">{title}</h2>{children}</section>;
}

/**
 * Settings › Health data (design-1202 round 2 → round 4, Taisun's pick 4a): the one home for the strap, the
 * health store and imports. Devices keeps a single WHOOP row that opens this page; Notifications and Backup
 * have their own tabs. The strap-only controls stay greyed until Amara owns the strap (round 3 pick).
 */
export function HealthDataView({ adapter, data }: { adapter?: StandaloneAdapter; data?: SystemSnapshot }) {
  const strapOn = useStrapOn();
  return (
    <div className="settings hx-health-data fx pk-host" data-tab="health-data">
      <PageHero title="Health data" statement="Strap, store and imports" />
      <HpPage domain="charge" label="Health data">
      <HealthDataScene />
      {/* Modern pass (decision 0073): every device as one card, side by side. */}
      <Group id="hd-devices" title="Devices">
        <div className="hx-row hx-row--g2">
          <StrapPanel />
          <HeartRateSensorGroup />
        </div>
      </Group>
      <Group id="hd-strap" title="WHOOP strap">
        {adapter && data && <WhoopPanel adapter={adapter} data={data} embedded />}
        <NoopTakeoverGroup />
        <TakeoverStepper />
      </Group>
      <Group id="hd-store" title="Store and imports">
        <div className="hx-row hx-row--g2">
          <StorageCard />
          <ImportsCard />
        </div>
        <NoopSettingsGroup />
      </Group>
      <Group id="hd-lucid" title="Lucid dreaming">
        <LucidSettingsCard />
      </Group>
      <Group id="hd-body" title="Body and goals">
        <SettingsCard />
      </Group>
      <More label="Checks and strap-only controls">
        <div className="fx">
          <TestCentreCard />
          <RawDataCard />
          <LimitsCard strapOn={strapOn === true} />
          <ScoringGuideCard />
          <BuildCard />
          <FusedCard />
          <FusedDayCard />
          {/* Once Amara owns the strap, the real buzz / sync / alarm controls are Strap controls above. */}
          {strapOn ? <AutomationsCard strapOn /> : (
            <StrapOnlyPreview><StrapControlsCard strapOn={false} /><AutomationsCard strapOn={false} /></StrapOnlyPreview>
          )}
        </div>
      </More>
      </HpPage>
    </div>
  );
}
