import { reactive } from "vue";
import api from "./api";

export const parking = reactive({ parkingEnabled: false, parkingOnLogin: false });
let revision = 0;

export function applyParkingSettings({ parkingEnabled, parkingOnLogin }) {
  revision++;
  Object.assign(parking, { parkingEnabled, parkingOnLogin });
}

export async function refreshParkingSettings() {
  const request = ++revision;
  try {
    const { data } = await api().get("schedule/parkingSettings");
    if (revision === request) applyParkingSettings(data);
  } catch {
    if (revision === request) applyParkingSettings({ parkingEnabled: false, parkingOnLogin: false });
  }
}
