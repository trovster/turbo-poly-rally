import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  // Relative base so dist/ works from any static host path (e.g. a GitHub Pages repo URL).
  base: './',
  devtools: {
    // Remove this `apply` property to enable devtools for build as well
    apply: 'serve',
  },
})
