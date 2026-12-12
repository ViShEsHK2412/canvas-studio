import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Served by apps/server (Vite in middleware mode), so the app and its API share one origin:
// http://127.0.0.1:4317 (planning/08 §4).
export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
})
