import { reactive } from "vue";
import scheduleOffers from "@/services/scheduleOffers";

// count and scheduleIds are personal unread alerts. followUps is shared lab work.
export const offerBadges = reactive({ count: 0, scheduleIds: [], followUps: { working: [], training: [] } });

let request = 0;
export async function refreshOfferBadges(signedIn = true) {
  const token = ++request;
  if (!signedIn) {
    Object.assign(offerBadges, { count: 0, scheduleIds: [], followUps: { working: [], training: [] } });
    return;
  }
  try {
    const { data } = await scheduleOffers.badges();
    if (token === request) Object.assign(offerBadges, { ...data, followUps: data.followUps ?? null });
    return data;
  } catch {
    // Keep the last known badge; the next refresh tries again.
    return false;
  }
}
