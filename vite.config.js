import { defineConfig } from 'vite'
import { resolve } from 'node:path'

export default defineConfig({
  server: { port: 5173, strictPort: true, host: '127.0.0.1' },
  build: {
    target: 'es2022',
    // (three is one library in one file; it cannot be usefully cut smaller than this)
    chunkSizeWarningLimit: 600,
    rolldownOptions: {
      input: { main: resolve(import.meta.dirname, 'index.html') },
      output: {
        // the libraries change far less often than the page does: kept in files of their own,
        // an edit to the copy does not make a returning visitor fetch them again
        codeSplitting: {
          groups: [
            { name: 'three', test: /node_modules[\\/]three/ },
            { name: 'motion', test: /node_modules[\\/](gsap|lenis)/ },
          ],
        },
      },
    },
  },
})
