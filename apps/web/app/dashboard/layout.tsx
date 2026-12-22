import { headers } from "next/headers";
import { RunCheckIn } from "../../components/dashboard/run-check-in";
import { SyncProvider } from "../../components/activities/sync-latest";
import { HomeDataProvider } from "../../components/dashboard/home-data";
import type { ReactNode } from "react";
import { DashboardFeaturesProvider } from "../../components/dashboard/dashboard-feature-context";
import { readCloudEnvironment } from "../../lib/server/cloud-environment";
import { shouldRenderOnlineUi } from "../../lib/server/online-ui-mode";
import { milestoneHomeEnabled } from "../../lib/server/milestone-home-feature";
import { calendarMonthSummaryEnabled } from "../../lib/server/calendar-month-summary-feature";
import { readDeploymentEnvironment } from "../../lib/server/deployment-environment";
import "./shared-dashboard-theme.css";
export const dynamic = "force-dynamic";
export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const scope = decodeURIComponent((await headers()).get("x-dashboard-scope") ?? "");
  const environment = readCloudEnvironment();
  const coachAvailable =
    shouldRenderOnlineUi(environment) && environment.features.coachUi;
  return (
    <DashboardFeaturesProvider
      deploymentEnvironment={readDeploymentEnvironment()}
      coachAvailable={coachAvailable}
      syncAvailable={shouldRenderOnlineUi(environment)}
      milestoneHomeEnabled={milestoneHomeEnabled()}
      calendarMonthSummaryEnabled={calendarMonthSummaryEnabled()}
    >
      <HomeDataProvider key={scope} scope={scope} className={calendarMonthSummaryEnabled() ? "shared-dashboard-theme" : undefined}>
        <SyncProvider>
          {children}
          {scope && <RunCheckIn scope={scope} />}
        </SyncProvider>
      </HomeDataProvider>
    </DashboardFeaturesProvider>
  );
}
