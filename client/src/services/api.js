import axios from "axios";
import { useMainStore } from "@/stores/mainStore";
import router from "@/router";

// 1. Create the persistent singleton
const apiClient = axios.create({
    baseURL: '/api/',
    timeout: 30000,
});

// 2. Request Interceptor: Attach token dynamically
apiClient.interceptors.request.use(
    (config) => {
        const store = useMainStore();
        if (store.token) {
            config.headers.Authorization = `Bearer ${store.token}`;
        }
        return config;
    },
    (error) => Promise.reject(error)
);

// 3. Response Interceptor: Global 401 handler
apiClient.interceptors.response.use(
    (response) => response,
    (error) => {
        if (error.response?.status === 401) {
            const store = useMainStore();
            // Ignore a late response from a previous login or a public request.
            if (!store.token || error.config?.headers?.Authorization !== `Bearer ${store.token}`) {
                return Promise.reject(error);
            }
            console.warn("Session expired. Redirecting to Login.");
            store.clearAll();
            
            // Wait for the first navigation so the return path is the real page.
            router.isReady().then(() => {
                const current = router.currentRoute.value;
                if (!store.token && current.name !== 'Login') {
                    router.push({ name: 'Login', query: { redirect: current.fullPath } });
                }
            });
        }
        return Promise.reject(error);
    }
);

export default () => apiClient;
