import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

// Dossier des images des cartes (hors Git) : data/cards/, à la racine du repo.
const DOSSIER_CARTES = fileURLToPath(new URL('../data/cards', import.meta.url))

/** En dev, sert /images/large/… et /images/thumb/… depuis data/cards/ (en prod, c'est
 * nginx : voir nginx.conf.template).
 *
 * Pas de `publicDir` : Vite COPIERAIT alors les images dans le build, et donc dans
 * l'image Docker du front. Elles ne doivent jamais en faire partie (contenu protégé).
 */
function imagesDesCartes(): Plugin {
  return {
    name: 'images-des-cartes',
    apply: 'serve', // seulement `npm run dev`, jamais au build
    configureServer(server) {
      // Ne reçoit que les adresses qui commencent par /images (préfixe retiré de req.url).
      server.middlewares.use('/images', (req, res) => {
        // Pas de next() : Vite répondrait par la page de l'appli (index.html, code 200),
        // et une image absente passerait inaperçue. On répond 404 nous-mêmes, comme nginx.
        const introuvable = () => {
          res.statusCode = 404
          res.end()
        }
        let chemin: string
        try {
          chemin = decodeURIComponent(
            new URL(req.url ?? '/', 'http://x').pathname,
          )
        } catch {
          introuvable() // adresse mal encodée (« %E0 »)
          return
        }
        // Comme nginx : seulement les deux sous-dossiers d'images, et rien qui remonte
        // ailleurs sur le disque (« /images/../../.env » donnerait un chemin hors du
        // dossier : refusé).
        const fichier = path.resolve(DOSSIER_CARTES, `.${chemin}`)
        const autorise = ['large', 'thumb'].some((dossier) =>
          fichier.startsWith(path.join(DOSSIER_CARTES, dossier) + path.sep),
        )
        if (!autorise || path.extname(fichier) !== '.webp') {
          introuvable()
          return
        }
        stat(fichier).then(
          (infos) => {
            if (!infos.isFile()) {
              introuvable()
              return
            }
            res.setHeader('Content-Type', 'image/webp')
            res.setHeader('Content-Length', infos.size)
            createReadStream(fichier).pipe(res)
          },
          // Fichier absent : images pas encore téléchargées (scripts/fetch_cards.py).
          introuvable,
        )
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  // Tailwind lit nos fichiers .tsx et ne génère que le CSS des classes réellement utilisées.
  plugins: [react(), tailwindcss(), imagesDesCartes()],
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
