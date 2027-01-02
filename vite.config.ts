import react from '@vitejs/plugin-react'
import {defineConfig} from 'vitest/config'

export default defineConfig(({ command, isPreview }) => ({
  plugins: [react()],
  // GitHub Pages serves the site from this folder. Page addresses vary in depth, so assets need absolute ones.
  base: command === 'build' || isPreview ? '/press-lab/' : '/',
  // Keep the embedded physics WASM and renderer cacheable across UI changes.
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          physics: ['@dimforge/rapier3d-compat'],
          renderer: ['three', '@react-three/fiber', '@react-three/drei'],
        },
      },
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 20_000,
  },
}))
