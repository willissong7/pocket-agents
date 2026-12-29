import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const serverTarget = process.env.VITE_SERVER_URL ?? 'http://127.0.0.1:3000';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom'],
          xterm: ['@xterm/xterm', '@xterm/addon-fit'],
          socket: ['socket.io-client'],
          qr: ['jsqr'],
        },
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/auth': {
        target: serverTarget,
        changeOrigin: true,
      },
      '/health': {
        target: serverTarget,
        changeOrigin: true,
      },
      '/socket.io': {
        target: serverTarget,
        ws: true,
        changeOrigin: true,
      },
    },
  },
});
