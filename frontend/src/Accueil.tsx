import { useState } from 'react'
import { deconnexion, ErreurApi, type Joueur } from './api'

type Props = {
  joueur: Joueur
  onDeconnecte: () => void
}

/** Accueil provisoire : le vrai (bouton « Ouvrir », dernières grosses cartes) arrive à
 * l'étape 6. La déconnexion ira alors dans le menu. */
export default function Accueil({ joueur, onDeconnecte }: Props) {
  const [erreur, setErreur] = useState<string | null>(null)

  async function seDeconnecter() {
    try {
      await deconnexion()
      // Plus de joueur : la route protégée renvoie d'elle-même vers /connexion.
      onDeconnecte()
    } catch (e) {
      setErreur(e instanceof ErreurApi ? e.message : 'Erreur inattendue.')
    }
  }

  return (
    <main>
      <h1>ZEvent Memory</h1>
      <p>Connecté en tant que {joueur.username}.</p>
      {erreur !== null && <p role="alert">{erreur}</p>}
      <button type="button" onClick={() => void seDeconnecter()}>
        Déconnexion
      </button>
    </main>
  )
}
