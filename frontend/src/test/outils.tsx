/* eslint-disable react-refresh/only-export-components -- cette règle sert au rechargement
   à chaud de Vite, qui ne concerne pas un fichier d'outils de test. */
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { vi } from 'vitest'
import App from '../App'

// Faux backend : chaque URL d'API renvoie la réponse choisie par le test. Une fonction
// plutôt qu'une Response toute faite, car le corps d'une Response ne se lit qu'une fois.
// Partial : une URL absente de l'objet donne undefined (TypeScript le sait alors).
export type FausseApi = Partial<Record<string, () => Response>>

export const json = (
  corps: unknown,
  status = 200,
  enTetes: Record<string, string> = {},
) =>
  new Response(JSON.stringify(corps), {
    status,
    headers: { 'Content-Type': 'application/json', ...enTetes },
  })

export const ALICE = { username: 'Alice', is_admin: false }
export const NON_CONNECTE = () => json({ detail: 'Non connecté' }, 401)

/** Stock renvoyé par défaut : 24 boosters, prochain dans une heure. */
export const STOCK_PAR_DEFAUT = () =>
  json({
    stock: 24,
    prochaine_recharge: new Date(Date.now() + 3_600_000).toISOString(),
  })

/** Chances renvoyées par défaut : les taux de regles.py, 12 épiques sur 25 jamais tirées. */
export const CHANCES_PAR_DEFAUT = () =>
  json({
    cinquieme_carte: [
      { rarity: 'COMMON', chance: 0.74 },
      { rarity: 'SPE', chance: 0.05 },
      { rarity: 'RARE', chance: 0.2 },
      { rarity: 'EPIC', chance: 0.01 },
    ],
    epiques_non_tirees: 12,
    epiques_total: 25,
  })

/** Remplace fetch par le faux backend. Renvoie le faux fetch, pour vérifier les appels.
 *
 * Trois routes ont une réponse par défaut, car la plupart des tests ne s'y intéressent
 * pas : GET /api/boosters (la barre du haut l'appelle sur chaque page d'un joueur
 * connecté), GET /api/cartes/dernieres (l'accueil, liste vide) et GET /api/cartes/chances
 * (l'accueil, les taux du jeu).
 */
export function simulerApi(api: FausseApi) {
  const toutes: FausseApi = {
    '/api/boosters': STOCK_PAR_DEFAUT,
    '/api/cartes/dernieres': () => json([]),
    '/api/cartes/chances': CHANCES_PAR_DEFAUT,
    ...api,
  }
  const fauxFetch = vi.fn((url: string) => {
    const reponse = toutes[url]
    if (reponse === undefined) {
      throw new Error(`Appel inattendu à ${url}`)
    }
    return Promise.resolve(reponse())
  })
  vi.stubGlobal('fetch', fauxFetch)
  return fauxFetch
}

/** Affiche l'appli comme si le navigateur était à l'adresse `url`. */
export function afficher(url = '/') {
  render(
    <MemoryRouter initialEntries={[url]}>
      <App />
    </MemoryRouter>,
  )
}
