import { More, PageHero } from "../ui";
import { AutomationsCard, FusedCard } from "../fitness/ComparePanel";
import { BackupCard, FusedDayCard, SettingsCard, TestCentreCard } from "../fitness/MorePages";
import { HealthNotificationsCard, ImportsCard, LimitsCard, StrapControlsCard, useStrapOn } from "../fitness/NoopPages";
import { StorageCard, TakeoverStepper } from "../fitness/HealthRound2";
import { StrapPanel } from "../fitness/StrapPanel";
import { NoopTakeoverGroup } from "./NoopTakeoverGroup";
import { HealthDataScene, HpPage, StrapOnlyPreview } from "../fitness/Round3";
import "../fitness/fitness.css";

/**
 * Settings › Health data (design-1202 round 2, Taisun's picks 3 and 4): where the health data comes from, how
 * much is on this Mac, the strap takeover, notifications, backup and the advanced NOOP pieces. The NOOP import
 * and strap rows moved here from Settings › Devices, which keeps a link. Round 3 (Dec 2): a premium scene leads
 * the page, and the strap-only controls show greyed out until Amara owns the strap (Taisun's pick).
 */
export function HealthDataView() {
  const strapOn = useStrapOn();
  return (
    <div className="settings hx-health-data fx pk-host" data-tab="health-data">
      <PageHero title="Settings" statement="Health data, all on this Mac" />
      <HpPage domain="charge" label="Health data">
      <HealthDataScene />
      <div className="hx-row hx-row--g2">
        <NoopTakeoverGroup />
        <StorageCard />
      </div>
      <TakeoverStepper />
      <div className="hx-row hx-row--g2">
        <StrapPanel />
        <ImportsCard />
      </div>
      <div className="hx-row hx-row--g2">
        <HealthNotificationsCard />
        <BackupCard />
      </div>
      <More label="Advanced">
        <div className="fx">
          <SettingsCard />
          <TestCentreCard />
          <FusedCard />
          <FusedDayCard />
          <LimitsCard />
          {strapOn ? <><StrapControlsCard strapOn={strapOn} /><AutomationsCard strapOn /></> : (
            <StrapOnlyPreview><StrapControlsCard strapOn={false} /><AutomationsCard strapOn={false} /></StrapOnlyPreview>
          )}
        </div>
      </More>
      </HpPage>
    </div>
  );
}
