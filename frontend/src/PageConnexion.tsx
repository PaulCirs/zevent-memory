import { useState, type SubmitEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { connexion, ErreurApi, inscription, type Joueur } from './api'

type Props = {
  /** 'connexion' sur /connexion, 'inscription' sur /inscription : même formulaire. */
  mode: 'connexion' | 'inscription'
  onConnecte: (joueur: Joueur) => void
}

// Mêmes règles que le serveur (NouveauCompte dans backend/src/app/routes/connexion.py).
// Les vérifier ici, c'est du confort : le joueur voit l'erreur sans attendre le serveur.
// Mais le serveur revérifie tout, on ne fait jamais confiance au navigateur.
const PSEUDO_VALIDE = /^[A-Za-z0-9_-]{3,20}$/
const REGLE_PSEUDO = '3 à 20 caractères : lettres sans accent, chiffres, _ et -'
const MOT_DE_PASSE_MIN = 12

// Classes partagées par les deux champs. aria-invalid: : style appliqué seulement quand
// l'attribut aria-invalid vaut true (champ en erreur).
const CHAMP =
  'rounded-xl border border-contour bg-fond px-3 py-2.5 focus:border-accent focus:outline-2 focus:outline-accent/30 aria-invalid:border-erreur'
const AIDE = 'min-h-5 text-sm text-erreur'
const LIEN = 'font-semibold text-clair underline hover:text-menthe'

type ErreursChamps = { username?: string; password?: string }

/** Ce qui ne va pas dans le formulaire, champ par champ (objet vide si tout va bien). */
function verifierChamps(
  estInscription: boolean,
  username: string,
  password: string,
): ErreursChamps {
  const erreurs: ErreursChamps = {}
  if (username === '') {
    erreurs.username = 'Indique ton pseudo.'
  } else if (estInscription && !PSEUDO_VALIDE.test(username)) {
    erreurs.username = REGLE_PSEUDO
  }

  // [...password] découpe en caractères. password.length, lui, compte des unités UTF-16 :
  // un emoji y vaut 2, alors que Python (le serveur) le compte pour 1. La règle ESLint
  // préférerait Intl.Segmenter (un emoji composé 👨‍👩‍👧 compté pour 1), mais on veut
  // justement compter comme le serveur : en points de code.
  // eslint-disable-next-line @typescript-eslint/no-misused-spread
  const longueur = [...password].length
  if (longueur === 0) {
    erreurs.password = 'Indique ton mot de passe.'
  } else if (estInscription && longueur < MOT_DE_PASSE_MIN) {
    erreurs.password = `${String(MOT_DE_PASSE_MIN)} caractères minimum (il en a ${String(longueur)}).`
  }
  return erreurs
}

export default function PageConnexion({ mode, onConnecte }: Props) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  // Calculées seulement au clic sur le bouton, puis figées jusqu'au clic suivant : rien
  // n'est affiché avant que le joueur ait essayé, et les messages ne bougent pas pendant
  // qu'il tape.
  const [erreurs, setErreurs] = useState<ErreursChamps>({})
  const [erreurApi, setErreurApi] = useState<string | null>(null)
  const [envoiEnCours, setEnvoiEnCours] = useState(false)
  const navigate = useNavigate()
  const estInscription = mode === 'inscription'

  async function envoyer(event: SubmitEvent<HTMLFormElement>) {
    // Sans ça, le navigateur enverrait le formulaire lui-même et rechargerait la page.
    event.preventDefault()
    setErreurApi(null)
    const nouvellesErreurs = verifierChamps(estInscription, username, password)
    setErreurs(nouvellesErreurs)
    if (Object.keys(nouvellesErreurs).length > 0) {
      return
    }

    setEnvoiEnCours(true)
    try {
      const joueur = await (estInscription ? inscription : connexion)(
        username,
        password,
      )
      onConnecte(joueur)
      // replace : la page de connexion ne reste pas dans l'historique, « Précédent »
      // ne ramène donc pas au formulaire.
      await navigate('/', { replace: true })
    } catch (e) {
      setErreurApi(e instanceof ErreurApi ? e.message : 'Erreur inattendue.')
      setEnvoiEnCours(false)
    }
  }

  return (
    // Carte centrée : mx-auto centre horizontalement un bloc de largeur limitée (max-w-sm).
    <main className="mx-auto mt-16 max-w-sm px-4">
      <p className="mb-6 text-center text-lg font-bold">
        ZEvent <span className="text-accent">Memory</span>
      </p>
      <div className="rounded-2xl border border-trait bg-linear-to-b from-calme/70 to-surface p-8 shadow-xl shadow-emeraude/5">
        <h1 className="mb-6 text-2xl font-bold">
          {estInscription ? 'Créer un compte' : 'Connexion'}
        </h1>
        {/* noValidate : le navigateur ne vérifie plus les champs lui-même. Ses bulles
          d'erreur sont souvent masquées par celle du gestionnaire de mots de passe ; on
          affiche nos propres messages sous chaque champ.
          onSubmit attend une fonction qui ne renvoie rien : `void` ignore la promesse
          (les erreurs sont déjà gérées dans envoyer). */}
        <form
          noValidate
          onSubmit={(event) => void envoyer(event)}
          className="flex flex-col gap-4"
        >
          <p className="flex flex-col gap-1">
            <label htmlFor="username" className="font-medium">
              Pseudo
            </label>
            {/* aria-invalid et aria-describedby : un lecteur d'écran annonce que le champ
              est en erreur, et lit le message associé. */}
            <input
              id="username"
              value={username}
              onChange={(e) => {
                setUsername(e.target.value)
              }}
              autoComplete="username"
              aria-invalid={erreurs.username !== undefined}
              aria-describedby="username-aide"
              className={CHAMP}
            />
            <small id="username-aide" className={AIDE}>
              {erreurs.username}
            </small>
          </p>
          <p className="flex flex-col gap-1">
            <label htmlFor="password" className="font-medium">
              Mot de passe
            </label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value)
              }}
              maxLength={256}
              // Indique au gestionnaire de mots de passe s'il doit proposer un mot de passe
              // enregistré ou en générer un nouveau.
              autoComplete={
                estInscription ? 'new-password' : 'current-password'
              }
              aria-invalid={erreurs.password !== undefined}
              aria-describedby="password-aide"
              className={CHAMP}
            />
            <small id="password-aide" className={AIDE}>
              {erreurs.password}
            </small>
          </p>
          {/* role="alert" : un lecteur d'écran annonce le message dès qu'il apparaît. */}
          {erreurApi !== null && (
            <p role="alert" className="text-erreur">
              {erreurApi}
            </p>
          )}
          <button
            type="submit"
            disabled={envoiEnCours}
            className="rounded-full degrade-accent px-6 py-3 font-semibold text-sur-accent hover:brightness-110 disabled:opacity-60"
          >
            {estInscription ? 'Créer mon compte' : 'Se connecter'}
          </button>
        </form>
      </div>
      <p className="mt-6 text-center text-discret">
        {estInscription ? (
          <>
            Déjà un compte ?{' '}
            <Link to="/connexion" className={LIEN}>
              Se connecter
            </Link>
          </>
        ) : (
          <>
            Pas encore de compte ?{' '}
            <Link to="/inscription" className={LIEN}>
              Créer un compte
            </Link>
          </>
        )}
      </p>
    </main>
  )
}
