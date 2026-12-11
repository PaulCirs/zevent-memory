import { useEffect, useState } from 'react'
import { ErreurApi } from './api'

/** Charge une donnée de l'API au premier affichage.
 *
 * Renvoie `donnees` (undefined tant que la réponse n'est pas arrivée) et `erreur` (null si
 * tout va bien). `charger` doit être une fonction définie hors du composant (comme
 * `chances` de api.ts) : elle n'est appelée qu'une fois.
 */
export function useDonnees<T>(charger: () => Promise<T>) {
  const [donnees, setDonnees] = useState<T | undefined>(undefined)
  const [erreur, setErreur] = useState<string | null>(null)

  useEffect(() => {
    // Si la page est quittée avant la réponse, on l'ignore : pas de mise à jour d'un
    // composant qui n'est plus affiché.
    let actif = true
    charger().then(
      (valeur) => {
        if (actif) setDonnees(valeur)
      },
      (e: unknown) => {
        if (actif) {
          setErreur(e instanceof ErreurApi ? e.message : 'Erreur inattendue.')
        }
      },
    )
    return () => {
      actif = false
    }
  }, [charger])

  return { donnees, erreur }
}
