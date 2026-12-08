import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig({
  // Tailwind lit nos fichiers .tsx et ne génère que le CSS des classes réellement utilisées.
  plugins: [react(), tailwindcss()],
  server: {
    // En dev, le navigateur ne parle qu'à Vite (port 5173) ;
    // Vite relaie les appels /api/* vers FastAPI (port 8000).
    proxy: {
      '/api': 'http://localhost:8000',
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
  },
})
