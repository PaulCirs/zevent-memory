import { useCallback, useEffect, useState } from 'react'
import { Outlet } from 'react-router'
import { stockBoosters, type Joueur, type Stock } from './api'
import BarreDuHaut from './BarreDuHaut'
import type { ContexteMiseEnPage } from './contexte'

type Props = {
  joueur: Joueur
  onDeconnecte: () => void
}

/** Cadre commun des pages d'un joueur connecté : la barre du haut, puis la page.
 *
 * <Outlet> est l'emplacement où React Router affiche la page de l'adresse en cours
 * (Accueil sur /, et plus tard Collection, Classement…). La barre reste en place quand
 * on change de page : elle n'est ni démontée ni rechargée.
 */
export default function MiseEnPage({ joueur, onDeconnecte }: Props) {
  // undefined : premier chargement en cours ; null : il a échoué (voir contexte.ts).
  const [stock, setStock] = useState<Stock | null | undefined>(undefined)

  const chargerStock = useCallback(() => {
    stockBoosters().then(setStock, () => {
      // API injoignable : on garde l'ancien stock s'il y en a un (la barre l'affiche
      // encore), sinon on passe à null : « boosters indisponibles ».
      // ?? : remplace seulement undefined et null, pas un stock (même de 0 booster).
      setStock((ancien) => ancien ?? null)
    })
  }, [])

  // Au premier affichage.
  useEffect(() => {
    chargerStock()
  }, [chargerStock])

  // À l'heure du prochain booster, on redemande le stock au serveur plutôt que d'ajouter 1
  // nous-mêmes : c'est lui qui compte les recharges (règles du jeu, plafond).
  // getTime() (un nombre) et pas la Date : deux Date de même heure sont des objets
  // différents, et l'effet repartirait à chaque chargement même si rien n'a changé.
  const echeance = stock?.prochaineRecharge?.getTime() ?? null
  useEffect(() => {
    if (echeance === null) {
      return // stock plein : pas de recharge en attente
    }
    // Une seconde de marge : on redemande juste APRÈS l'échéance, quand le serveur a
    // bien compté le nouveau booster.
    const delai = Math.max(0, echeance - Date.now()) + 1000
    const minuteur = setTimeout(chargerStock, delai)
    return () => {
      clearTimeout(minuteur)
    }
  }, [echeance, chargerStock])

  const contexte: ContexteMiseEnPage = {
    joueur,
    stock,
    mettreAJourStock: setStock,
  }

  return (
    // Colonne flex sur toute la hauteur de l'écran : une page peut prendre la place qui
    // reste sous la barre (flex-1), par exemple pour centrer son contenu verticalement.
    <div className="flex min-h-screen flex-col">
      <BarreDuHaut stock={stock} onDeconnecte={onDeconnecte} />
      <Outlet context={contexte} />
    </div>
  )
}
