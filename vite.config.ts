import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  build: {
    target: 'chrome116',
    modulePreload: { polyfill: false },
    rolldownOptions: { input: 'sidepanel.html' },
    chunkSizeWarningLimit: 4500,
  },
  worker: { format: 'es' },
})
