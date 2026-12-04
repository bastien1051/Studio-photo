import { defineConfig } from 'vitest/config'

// Chemins relatifs : le site est servi sous /Studio-photo/ et l’APK
// doit aussi pouvoir ouvrir la copie embarquée hors connexion.
export default defineConfig({
  base: './',
  server: { host: '0.0.0.0', port: 4180, strictPort: true },
  preview: { host: '0.0.0.0', port: 4180, strictPort: true },
  optimizeDeps: { exclude: ['@huggingface/transformers'] },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2500,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('@huggingface/transformers')) return 'transformers'
          if (id.includes('ag-psd')) return 'psd'
          if (id.includes('onnxruntime')) return 'onnx'
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
