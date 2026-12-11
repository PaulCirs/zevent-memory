import { useEffect, useState, type ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router'
import Accueil from './Accueil'
import { moi, type Joueur } from './api'
import Collection from './Collection'
import MiseEnPage from './MiseEnPage'
import Ouverture from './Ouverture'
import PageConnexion from './PageConnexion'

// undefined : on ne sait pas encore (GET /api/moi en cours) ; null : personne n'est
// connecté. Sans l'état « on ne sait pas », la page de connexion s'afficherait un
// instant au chargement, même pour un joueur connecté.
type EtatJoueur = Joueur | null | undefined

export default function App() {
  const [joueur, setJoueur] = useState<EtatJoueur>(undefined)
  const [serveurInjoignable, setServeurInjoignable] = useState(false)

  // Au chargement : le navigateur a peut-être un cookie de session valide.
  useEffect(() => {
    moi()
      .then(setJoueur)
      .catch(() => {
        setServeurInjoignable(true)
      })
  }, [])

  if (serveurInjoignable) {
    return (
      <p role="alert" className="p-8">
        Serveur injoignable, réessaie dans un instant.
      </p>
    )
  }
  if (joueur === undefined) {
    return <p className="p-8 text-discret">Chargement…</p>
  }

  // <Navigate> redirige : on ne voit la page de connexion que déconnecté, et
  // l'accueil que connecté. `replace` évite d'empiler la redirection dans l'historique.
  const siDeconnecte = (page: ReactNode) =>
    joueur === null ? page : <Navigate to="/" replace />

  // key : les deux routes affichent un PageConnexion au même endroit. Sans key différente,
  // React réutiliserait le même composant en passant de l'une à l'autre, et garderait son
  // état (message d'erreur, champs remplis). Une autre key = un composant neuf.
  return (
    <Routes>
      <Route
        path="/connexion"
        element={siDeconnecte(
          <PageConnexion
            key="connexion"
            mode="connexion"
            onConnecte={setJoueur}
          />,
        )}
      />
      <Route
        path="/inscription"
        element={siDeconnecte(
          <PageConnexion
            key="inscription"
            mode="inscription"
            onConnecte={setJoueur}
          />,
        )}
      />
      {/* Route « de mise en page » : pas d'adresse à elle, elle entoure les pages d'un
          joueur connecté (barre du haut + la page, affichée dans son <Outlet>). */}
      <Route
        element={
          joueur === null ? (
            <Navigate to="/connexion" replace />
          ) : (
            <MiseEnPage
              joueur={joueur}
              onDeconnecte={() => {
                setJoueur(null)
              }}
            />
          )
        }
      >
        <Route path="/" element={<Accueil />} />
        {/* Pas d'onglet dans la barre : on y arrive par le bouton de l'accueil. */}
        <Route path="/ouverture" element={<Ouverture />} />
        <Route path="/collection" element={<Collection />} />
      </Route>
      {/* Toute autre adresse : retour à l'accueil (qui renvoie vers /connexion au besoin). */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
