import { redirect } from "next/navigation";
import { ExternalCoachReview } from "../../../components/coaching/external-coach-review";
import { readCloudEnvironment } from "../../../lib/server/cloud-environment";
import { shouldRenderOnlineUi } from "../../../lib/server/online-ui-mode";
export const dynamic = "force-dynamic";
export default function CoachReviewPage() {
  if (!shouldRenderOnlineUi(readCloudEnvironment())) redirect("/dashboard");
  return <ExternalCoachReview />;
}
