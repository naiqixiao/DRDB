import { reactive } from "vue";
import ai from "@/services/ai";

const REFRESH_MS = 60000;
const off = () => ({ available: false, trainingOnly: true });

// Shared by every AI control. Everything stays hidden until the server confirms AI is usable.
export const aiStatus = reactive({ email: off(), familySummary: off() });

let checkedAt = 0;
let latest = 0;

export async function refreshAiStatus(force = false) {
  if (!force && Date.now() - checkedAt < REFRESH_MS) return;
  checkedAt = Date.now();
  const request = ++latest;
  let next = {};
  try {
    next = (await ai.status()).data || {};
  } catch {
    checkedAt = 0; // Try again the next time a control is shown.
  }
  if (request !== latest) return;
  aiStatus.email = next.email || off();
  aiStatus.familySummary = next.familySummary || off();
}

/** Whether to show an AI control for this family. feature: "email" or "familySummary". */
export function canUseAi(feature, family) {
  const status = aiStatus[feature];
  return Boolean(status.available && family?.id && (!status.trainingOnly || family.TrainingSet));
}
