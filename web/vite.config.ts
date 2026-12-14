import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

// Dev: run the server (`npm run dev` in the repository root), then `npm run dev` here; /api goes to the server.
export default defineConfig({
  // Tailwind v4 + daisyUI 5 (see src/style.css), compiled into the hashed CSS file at build time: no CDN, no inline style.
  plugins: [tailwindcss(), vue()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // Never inline assets as data: URIs; the CSP allows only same-origin files.
    assetsInlineLimit: 0,
  },
  server: {
    proxy: { '/api': 'http://localhost:3000' },
  },
});
