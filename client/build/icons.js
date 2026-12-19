import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import subsetFont from 'subset-font'

const require = createRequire(import.meta.url)
const stylesheet = '@mdi/font/css/materialdesignicons.css'
const read = file => readFileSync(file, 'utf8')

// Keep the full icon set during development so new icons work immediately.
export function subsetIcons() {
  const directory = resolve('node_modules/.cache/drdb-icons')
  const output = resolve(directory, 'icons.css')
  return {
    name: 'drdb-icons',
    apply: 'build',
    config: () => ({ resolve: { alias: { [stylesheet]: output } } }),
    async buildStart() {
      // Email test categories arrive from the API. Docker builds only have client/.
      const icons = new Set([
        'mdi-account-clock-outline', 'mdi-account-plus-outline', 'mdi-calendar-alert',
        'mdi-clipboard-check-outline', 'mdi-clock-alert-outline', 'mdi-flask-outline',
        'mdi-lock-check-outline', 'mdi-lock-reset', 'mdi-message-alert-outline', 'mdi-phone-alert',
      ])
      const files = readdirSync('src', { recursive: true })
        .filter(file => /\.(vue|js|ts|css)$/.test(file))
        .map(file => resolve('src', file))
      files.push(require.resolve('vuetify/iconsets/mdi'))
      for (const file of files) {
        this.addWatchFile(file)
        for (const name of read(file).match(/mdi-[\w-]+/g) || []) icons.add(name)
      }

      const glyphs = new Set()
      const css = read(require.resolve(stylesheet))
        .replace(/src:[^;]+;/g, '')
        .replace('@font-face {', '@font-face { src: url("./icons.woff2") format("woff2");')
        .replace(/\.(mdi-[\w-]+)::before\s*\{\s*content: "\\([\da-f]+)";\s*\}/gi,
          (rule, name, hex) => {
            // appointmentDetails builds the numeric icon name at runtime.
            if (!icons.has(name) && !/^mdi-numeric-[\d-]+(plus-)?circle-outline$/.test(name)) return ''
            glyphs.add(String.fromCodePoint(parseInt(hex, 16)))
            return rule
          })
      if (!glyphs.size) this.error('No MDI glyphs found. Check the font stylesheet format.')
      const font = readFileSync(require.resolve('@mdi/font/fonts/materialdesignicons-webfont.woff2'))
      const subset = await subsetFont(font, [...glyphs].join(''), { targetFormat: 'woff2' })
      mkdirSync(directory, { recursive: true })
      writeFileSync(resolve(directory, 'icons.woff2'), subset)
      writeFileSync(output, css)
    },
  }
}
