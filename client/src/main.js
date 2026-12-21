import { createApp } from 'vue'
import './style.css'
import './design-system.css'
import App from './App.vue'

// Vuetify
import 'vuetify/styles'
import { createVuetify } from 'vuetify'
import '@mdi/font/css/materialdesignicons.css'

// Global parameters plugin
import parameters from './plugins/parameters'
import smoothDialogs from './plugins/smoothDialogs'
import { countLabel, pluralWord } from './utils/plural'

const vuetify = createVuetify({
    theme: {
        defaultTheme: 'light',
        themes: {
            light: {
                colors: {
                    primary: '#1E40AF',
                    secondary: '#3B82F6',
                    tertiary: '#607D8B',
                    quaternary: '#607D8B',
                    background: '#F8FAFC',
                    textbackground: '#FFFFFF',
                    warning: '#F59E0B',
                },
            },
        },
    },
})

import { createPinia } from 'pinia'
import piniaPluginPersistedstate from 'pinia-plugin-persistedstate'

import router from './router'

const isGoogleCallback = /^\/oauth\/callback(?:\/index\.html|\/)?$/.test(window.location.pathname)

const practiceFrame = window.parent !== window && location.search === '?practice-frame'
if (practiceFrame) {
    // No persisted store or authentication in the embedded practice screens.
    window.mountPractice = async (bridge) => {
        delete window.mountPractice
        const { mountPractice } = await import('./training/mount')
        return mountPractice(bridge, configure)
    }
} else if (isGoogleCallback) {
    document.title = 'Connect Google Account · DRDB'
    import('./components/GoogleOAuthCallback.vue').then(({ default: GoogleOAuthCallback }) => {
        createApp(GoogleOAuthCallback).use(vuetify).mount('#app')
    })
} else {
    configure(App, router, true).mount('#app')
}

function configure(root, routes, persist = false) {
    const app = createApp(root)

    const pinia = createPinia()
    if (persist) pinia.use(piniaPluginPersistedstate)

    app.use(vuetify)
    app.use(pinia)
    app.use(routes)
    app.use(parameters)
    // App-wide: dialogs animate their height when content changes; $countLabel(3, 'family', 'families').
    app.use(smoothDialogs)
    app.config.globalProperties.$countLabel = countLabel
    app.config.globalProperties.$plural = pluralWord
    return app
}
