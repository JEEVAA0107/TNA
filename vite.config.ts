import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    watch: {
      usePolling: true,
      interval: 1000,
    },
    warmup: {
      clientFiles: [
        './client/App.tsx',
        './client/components/HomeView.tsx',
        './client/components/EntryFormView.tsx',
        './client/components/WorkflowTimeline.tsx',
      ],
    },
  },
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
    target: 'es2022',
  },
});
