import fs from 'fs';
import path from 'path';
import { defineConfig, loadEnv, Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Generates `dist/precache-manifest.json` on every production build containing all
 * hashed JS/CSS module chunks so the PWA Service Worker precaches every module
 * for 100% offline-first navigation (zero "Erreur de chargement du module" offline).
 */
function smarthostoPrecacheManifestPlugin(): Plugin {
  return {
    name: 'smarthosto-precache-manifest',
    closeBundle() {
      const distDir = path.resolve(__dirname, 'dist');
      const assetsDir = path.join(distDir, 'assets');
      if (!fs.existsSync(distDir)) return;

      const assets = new Set<string>([
        '/',
        '/index.html',
        '/manifest.webmanifest',
        '/icons/icon-192.png',
        '/icons/icon-512.png',
        '/images/african-hospital-bg.jpg',
      ]);

      if (fs.existsSync(assetsDir)) {
        const files = fs.readdirSync(assetsDir);
        files.forEach((f) => {
          if (/\.(js|mjs|css|svg|png|jpg|jpeg|webp|woff2?)$/i.test(f)) {
            assets.add(`/assets/${f}`);
          }
        });
      }

      const manifest = {
        version: `v-${Date.now()}`,
        generatedAt: new Date().toISOString(),
        assets: Array.from(assets),
      };

      fs.writeFileSync(
        path.join(distDir, 'precache-manifest.json'),
        JSON.stringify(manifest, null, 2),
        'utf-8'
      );
    },
  };
}

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, '.', '');
    return {
      server: {
        port: 3000,
        host: '0.0.0.0',
        hmr: false,
      },
      plugins: [react(), smarthostoPrecacheManifestPlugin()],
      define: {
        'process.env.API_KEY': JSON.stringify(env.GEMINI_API_KEY),
        'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY),
        'process.env.NVIDIA_API_KEY': JSON.stringify(env.NVIDIA_API_KEY || ''),
        'process.env.NVIDIA_MODEL': JSON.stringify(env.NVIDIA_MODEL || 'nvidia/nemotron-3.5-super-vl-120b-a12b')
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      },
      build: {
        target: 'esnext',
        chunkSizeWarningLimit: 900,
        rollupOptions: {
          output: {
            manualChunks: {
              'vendor-firebase': ['firebase/app', 'firebase/firestore', 'firebase/auth', 'firebase/storage'],
              'vendor-icons': ['lucide-react'],
              'vendor-charts': ['recharts'],
              'vendor-pdf': ['jspdf', 'jspdf-autotable', 'html2canvas'],
              'vendor-motion': ['motion']
            }
          }
        }
      }
    };
});
