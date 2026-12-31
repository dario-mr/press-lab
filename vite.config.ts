import react from '@vitejs/plugin-react'
import {defineConfig} from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  base: './',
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
})
