import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',   // never reload by itself: src/update.ts shows an Update bar
      includeAssets: ['favicon.svg', 'icon-180.png'],
      manifest: {
        name: 'Arth – Net worth & money plan',
        short_name: 'Arth',
        description: 'Private tracker for your net worth, loans and goals. Your data stays in your own Google Drive.',
        theme_color: '#0f766e',
        background_color: '#f4f5f7',
        display: 'standalone',
        start_url: './',
        scope: './',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: { globPatterns: ['**/*.{js,mjs,css,html,svg,png}'], globIgnores: ['ocr/**', 'pdfjs/**'], maximumFileSizeToCacheInBytes: 3 * 1024 * 1024 },
    }),
  ],
})
