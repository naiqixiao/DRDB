import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

import vuetify from 'vite-plugin-vuetify'
import { subsetIcons } from './build/icons.js'
export default defineConfig({
  plugins: [vue(), vuetify({ autoImport: true }), subsetIcons()],
  // Apache serves existing directories before the SPA fallback.
  build: {
    rollupOptions: {
      output: {
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          if (!id.includes('/node_modules/')) return
          if (/\/(vue|@vue|pinia|vue-router|pinia-plugin-persistedstate)\//.test(id)) return 'vue'
          if (id.includes('/vuetify/')) return 'vuetify'
          if (/\/moment(-timezone)?\//.test(id)) return 'datetime'
          if (id.includes('/axios/')) return 'http'
        },
      },
      input: {
        app: fileURLToPath(new URL('./index.html', import.meta.url)),
        googleCallback: fileURLToPath(new URL('./oauth/callback/index.html', import.meta.url)),
      },
    },
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  server: {
    host: true,
    proxy: {
      '/api': {
        target: process.env.DRDB_API_TARGET || 'http://localhost:3000',
        changeOrigin: true
      }
    }
  }
})
