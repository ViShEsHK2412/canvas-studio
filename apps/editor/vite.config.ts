import babel from '@rolldown/plugin-babel'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const target = `http://127.0.0.1:${process.env.CANVAS_PORT ?? 4317}`

export default defineConfig({
  plugins: [react(), babel({ presets: [reactCompilerPreset()] })],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': { target },
      '/ws': { target, ws: true },
      '/assets': { target },
    },
  },
})
