/// <reference types="vitest/config" />
import { copyFileSync } from 'node:fs'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// GitHub Pages serves this repo at https://SLuo490.github.io/leet-journey/,
// so builds use that base for asset URLs. The dev server serves the same
// path: http://localhost:5173/leet-journey/
const pagesBase = '/leet-journey/'

// GitHub Pages serves 404.html for unknown paths; copying index.html there
// lets client-side routes (e.g. /topic/:topicId) survive a hard refresh.
function spa404Fallback(outDir: string): Plugin {
  return {
    name: 'spa-404-fallback',
    apply: 'build',
    closeBundle() {
      copyFileSync(
        path.resolve(outDir, 'index.html'),
        path.resolve(outDir, '404.html')
      )
    },
  }
}

export default defineConfig({
  base: pagesBase,
  plugins: [react(), spa404Fallback('dist')],
  test: {
    // Pure-logic and storage tests run in node; component smoke tests use jsdom.
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.mjs'],
  },
})
