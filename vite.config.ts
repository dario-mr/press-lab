import react from '@vitejs/plugin-react'
import {defineConfig} from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  // The site has its own domain, so it's served from the root. Page addresses vary in depth, so assets need absolute ones.
  base: '/',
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
