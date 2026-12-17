import { createApp } from 'vue'
import './style.css'
import './design-system.css'
import App from './App.vue'

// Vuetify
import 'vuetify/styles'
import { createVuetify } from 'vuetify'
import * as components from 'vuetify/components'
import * as directives from 'vuetify/directives'
import '@mdi/font/css/materialdesignicons.css'

// Global parameters plugin
import parameters from './plugins/parameters'
import smoothDialogs from './plugins/smoothDialogs'
import { countLabel, pluralWord } from './utils/plural'

const vuetify = createVuetify({
    components,
    directives,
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

if (isGoogleCallback) {
    document.title = 'Connect Google Account · DRDB'
    import('./components/GoogleOAuthCallback.vue').then(({ default: GoogleOAuthCallback }) => {
        createApp(GoogleOAuthCallback).use(vuetify).mount('#app')
    })
} else {
    const app = createApp(App)

    const pinia = createPinia()
    pinia.use(piniaPluginPersistedstate)

    app.use(vuetify)
    app.use(router)
    app.use(pinia)
    app.use(parameters)
    // App-wide: dialogs animate their height when content changes; $countLabel(3, 'family', 'families').
    app.use(smoothDialogs)
    app.config.globalProperties.$countLabel = countLabel
    app.config.globalProperties.$plural = pluralWord
    app.mount('#app')
}
