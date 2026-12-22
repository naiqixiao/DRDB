# DRDB Frontend (client) - Customization Guide

This guide explains how to customize the visual appearance of the DRDB frontend application.

## 🎨 Colors & Theme

The application uses a dual-layer styling system: Vuetify theme for components and a custom Design System for global variables.

### 1. Brand Colors (Vuetify)
To change the primary brand colors (buttons, toolbars, active states), modify the theme configuration in:
`src/main.js`

Look for the `colors` object:
```javascript
colors: {
  primary: '#1E40AF',   // Main brand color
  secondary: '#3B82F6', // Accent color
  background: '#F8FAFC', // App background
  warning: '#F59E0B',   // Warning states
  // ...
}
```

### 2. Global Design Variables
Detailed styling for spacing, borders, shadows, and status badges is managed via CSS variables in:
`src/design-system.css`

You can change status colors and field appearances here:
```css
:root {
  --ds-success: #10B981;
  --ds-error: #EF4444;
  --ds-radius-md: 8px;
  /* Font Families */
  --ds-font-family-heading: 'Fira Code', monospace;
  --ds-font-family-body: 'Fira Sans', sans-serif;
}
```

---

## 🖼️ Logo & Branding

### 1. Replacing the Logo
The logo used on the login page is located at:
`src/assets/logo.png`

Simply replace this file with your own logo. Ensure the aspect ratio remains consistent or update the `height` in `src/views/Login.vue`.

### 2. Changing the App Name
To update the "DRDB" text displayed on the login screen, edit:
`src/views/Login.vue` (around line 11)

---

## 🔡 Fonts

The system defaults to **Fira Code** for headings and **Fira Sans** for body text. To use different fonts:

1.  Import your desired fonts in `index.html` or `src/design-system.css`.
2.  Update the `--ds-font-family-heading` and `--ds-font-family-body` variables in `src/design-system.css`.

---

## 🚀 Development

To start the development server:
```bash
npm install
npm run dev
```

## Adding a researcher guide

Place a public HTML file directly in `public/guides/`, for example
`room-booking-guide.html`. Use fictional data and descriptive alt text for
screenshots. Keep drafts outside this folder. The login page links to the
library, so anyone can read published guides.

The Vite plugin in `build/guides.js` discovers the HTML files on page load in
development and at build time in production. Reserve `index.html` for the
generated library. The directory reads the title, description and section
links using the markup below. Keep the double quotes and attribute order.

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Room booking · DRDB</title>
  <meta name="description" content="Check the calendar and reserve a testing room.">
  <link rel="stylesheet" href="screens.css">
</head>
<body>
  <main>
    <a class="all-guides" href="index.html">← All DRDB guides</a>
    <h1>Room booking</h1>
    <nav class="toc" aria-label="On this page">
      <a href="#availability">Check availability</a>
    </nav>
    <h2 id="availability">Check availability</h2>
  </main>
</body>
</html>
```

Use unique section IDs with letters, digits, hyphens or underscores.
Run `npm run dev` and visit `/guides/index.html` to check search and links.
Run `npm run build` and deploy `dist/` to publish the updated library.
The build checks that indexed sections exist.

For a shortcut in a Vue screen, import `@/components/GuideLink.vue` and use
`<GuideLink file="room-booking-guide.html" label="Guide" title="Room booking guide" />`.
Omit the props to link to the whole library.
