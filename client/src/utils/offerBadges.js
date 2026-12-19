import { reactive } from "vue";
import scheduleOffers from "@/services/scheduleOffers";

// Family responses to offered times that were routed to the signed-in user and
// that they have not opened yet (docs/google-forms-time-slot-offers-plan.md).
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
    if (token === request) Object.assign(offerBadges, data);
  } catch {
    // Keep the last known badge; the next refresh tries again.
  }
}
