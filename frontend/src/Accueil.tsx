import { useMiseEnPage } from './contexte'

/** Accueil provisoire : le vrai (bouton « Ouvrir », dernières grosses cartes) arrive avec
 * la sous-issue 6.3. */
export default function Accueil() {
  const { joueur } = useMiseEnPage()
  return (
    <main className="mx-auto max-w-6xl px-4 py-12 md:px-8">
      <h1 className="text-3xl font-bold">Accueil</h1>
      <p className="mt-2 text-discret">
        Connecté en tant que {joueur.username}.
      </p>
    </main>
  )
}
