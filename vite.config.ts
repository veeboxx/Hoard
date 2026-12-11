import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Tauri expects a fixed port in dev and a relative base for the bundled app.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  base: './',
  server: { port: 1420, strictPort: true },
  build: { target: 'safari15', outDir: 'dist', sourcemap: false },
  test: { include: ['src/**/*.test.ts', 'mcp/**/*.test.ts'] },
} as never);
