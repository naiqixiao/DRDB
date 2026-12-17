import { reactive } from "vue";
import api from "@/services/api";

// Bookings whose tracked family email bounced and is still open in Family replies.
// Shared so the schedule table updates when the reply queue resolves a bounce.
export const deliveryFailures = reactive({ lab: null, bySchedule: {} });

let request = 0;
export async function refreshDeliveryFailures(lab, trainingMode = false) {
  const token = ++request;
  if (!lab || trainingMode) {
    Object.assign(deliveryFailures, { lab, bySchedule: {} });
    return;
  }
  try {
    const { data } = await api().get("family-email-replies/delivery-failures", { params: { lab } });
    if (token !== request) return;
    deliveryFailures.lab = lab;
    deliveryFailures.bySchedule = Object.fromEntries(data.map(row => [row.scheduleId, row]));
  } catch {
    // Labs outside the pilot answer 404; show no markers rather than an error.
    if (token === request) Object.assign(deliveryFailures, { lab, bySchedule: {} });
  }
}
