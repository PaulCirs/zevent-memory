import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { maCollection, type CarteDeCollection } from './api'
import { useMiseEnPage } from './contexte'
import { cleMemoireFiltres, lireMemoire } from './filtresCollection'
import { useDonnees } from './useDonnees'
import VueCollection from './VueCollection'

/** Adresse du détail d'une carte. encodeURIComponent : un numéro est du texte (« BO1 ») ;
 * s'il contenait un jour un caractère spécial (espace, /, ?), l'adresse resterait valide. */
function lienDetail(carte: CarteDeCollection): string {
  return `/collection/${encodeURIComponent(carte.number)}`
}

/** Page Collection : toutes les cartes du jeu, possédées ou non, par le joueur connecté. */
export default function Collection() {
  const { joueur } = useMiseEnPage()
  const [params, setParams] = useSearchParams()
  const { donnees: cartes, erreur } = useDonnees(maCollection)
  const memoire = cleMemoireFiltres(joueur.username)

  // Arrivée sans filtre dans l'adresse (l'onglet Collection mène à /collection tout court) :
  // on reprend les filtres mémorisés, s'il y en a. Une adresse AVEC filtres (lien, bouton
  // Retour) passe avant la mémoire.
  // useState(() => …) : la fonction ne tourne qu'au PREMIER affichage. Plus tard, une
  // adresse vide veut dire que le joueur a retiré ses filtres sur place : il ne faut surtout
  // pas les lui remettre.
  const [aReprendre] = useState(() =>
    params.size === 0 ? lireMemoire(memoire) : null,
  )
  // Une seule fois : setParams change à chaque changement d'adresse, ce qui relance l'effet.
  // Sans ce drapeau, retirer ses filtres sur place les ferait revenir aussitôt. (Une ref se
  // lit dans un effet, jamais pendant l'affichage.)
  const repris = useRef(false)
  useEffect(() => {
    if (aReprendre === null || repris.current) return
    repris.current = true
    // replace : pas d'étape ajoutée à l'historique, Retour ne ramène pas sur /collection
    // sans filtre. Pas de « clignotement » de la grille : elle attend encore les cartes.
    setParams(aReprendre, { replace: true })
  }, [aReprendre, setParams])

  return (
    <main className="mx-auto flex w-full max-w-page flex-col gap-6 px-4 py-8 md:px-8 md:py-12">
      <h1 className="text-2xl font-bold md:text-3xl">Ma collection</h1>
      {erreur !== null ? (
        <p role="alert" className="text-erreur">
          {erreur}
        </p>
      ) : cartes === undefined ? (
        <p className="text-discret">Chargement…</p>
      ) : (
        <VueCollection
          cartes={cartes}
          lienCarte={lienDetail}
          memoire={memoire}
        />
      )}
    </main>
  )
}
