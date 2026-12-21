import { createMemoryHistory, createRouter } from "vue-router";
import { useMainStore } from "@/stores/mainStore";
import { installPracticeClient } from "@/services/api";
import { practiceClient, project } from "./practiceClient";
import PracticeRoot from "./PracticeRoot.vue";

export async function mountPractice(bridge, configure) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/family", name: "Family information", component: () => import("@/views/Family.vue") },
      { path: "/schedule", name: "Schedule studies", component: () => import("@/views/Schedule.vue") },
      {
        path: "/appointment",
        name: "Study appointments",
        component: () => import("@/views/Appointment.vue")
      },
      { path: "/:pathMatch(.*)*", redirect: "/family" }
    ]
  });
  const app = configure(PracticeRoot, router);
  const store = useMainStore();
  const w = bridge.read();
  store.$patch({
    ...bridge.profile,
    trainingStatus: "active",
    timeZone: w.zone,
    labEmailStatus: true,
    adminEmailStatus: true,
    labEmail: "practice@example.invalid",
    studies: project(w, bridge.profile).studies,
    testingRooms: [],
    labSettings: {},
    emailOpening: "Hello",
    emailClosing: "Thank you",
    tyEmailClosing: "Thank you",
    location: "Practice room"
  });
  installPracticeClient(practiceClient(bridge));
  app.provide("practiceInbox",bridge);
  await router.replace(bridge.start);
  await router.isReady();
  app.mount("#app");
  return path => router.replace(path);
}
