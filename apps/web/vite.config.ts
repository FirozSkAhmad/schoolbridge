import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'SchoolBridge',
        short_name: 'SchoolBridge',
        description: 'Attendance and parent messages on WhatsApp',
        theme_color: '#1f6f50',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '/',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }],
      },
      workbox: {
        navigateFallback: '/index.html',
        // API calls are never cached by the service worker; attendance has its own offline queue.
        navigateFallbackDenylist: [/^\/api/, /^\/webhooks/],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:4000', '/webhooks': 'http://localhost:4000', '/health': 'http://localhost:4000' },
  },
});
