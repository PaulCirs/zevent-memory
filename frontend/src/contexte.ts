import { useOutletContext } from 'react-router'
import type { Joueur, Stock } from './api'

/** Ce que la mise en page (MiseEnPage) partage avec les pages qu'elle affiche.
 *
 * Le stock est chargé une seule fois, par la mise en page : la barre du haut et les pages
 * (Accueil, Ouverture) lisent la même valeur, et une ouverture la met à jour pour tous.
 */
export type ContexteMiseEnPage = {
  joueur: Joueur
  /** undefined pendant le premier chargement ; null si l'API n'a pas répondu (et
   * qu'aucun stock n'avait encore été chargé). */
  stock: Stock | null | undefined
  /** Remplace le stock (par exemple avec celui que renvoie une ouverture). */
  mettreAJourStock: (stock: Stock) => void
}

/** À utiliser dans une page affichée par MiseEnPage (via son <Outlet>). */
export function useMiseEnPage(): ContexteMiseEnPage {
  return useOutletContext<ContexteMiseEnPage>()
}
