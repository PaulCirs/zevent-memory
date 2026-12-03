import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App'

// Faux backend : chaque URL d'API renvoie la réponse choisie par le test. Une fonction
// plutôt qu'une Response toute faite, car le corps d'une Response ne se lit qu'une fois.
// Partial : une URL absente de l'objet donne undefined (TypeScript le sait alors).
type FausseApi = Partial<Record<string, () => Response>>

const json = (corps: unknown, status = 200) =>
  new Response(JSON.stringify(corps), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

const ALICE = { username: 'Alice', is_admin: false }
const NON_CONNECTE = () => json({ detail: 'Non connecté' }, 401)

function simulerApi(api: FausseApi) {
  const fauxFetch = vi.fn((url: string) => {
    const reponse = api[url]
    if (reponse === undefined) {
      throw new Error(`Appel inattendu à ${url}`)
    }
    return Promise.resolve(reponse())
  })
  vi.stubGlobal('fetch', fauxFetch)
  return fauxFetch
}

/** Affiche l'appli comme si le navigateur était à l'adresse `url`. */
function afficher(url = '/') {
  render(
    <MemoryRouter initialEntries={[url]}>
      <App />
    </MemoryRouter>,
  )
}

function remplir(username: string, password: string) {
  fireEvent.change(screen.getByLabelText('Pseudo'), {
    target: { value: username },
  })
  fireEvent.change(screen.getByLabelText('Mot de passe'), {
    target: { value: password },
  })
}

describe('App', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe('au chargement', () => {
    it('envoie vers la connexion quand personne n’est connecté', async () => {
      simulerApi({ '/api/moi': NON_CONNECTE })

      afficher('/')

      expect(
        await screen.findByRole('heading', { name: 'Connexion' }),
      ).toBeInTheDocument()
    })

    it('affiche l’accueil quand le joueur est déjà connecté', async () => {
      simulerApi({ '/api/moi': () => json(ALICE) })

      afficher('/')

      expect(
        await screen.findByText('Connecté en tant que Alice.'),
      ).toBeInTheDocument()
    })

    it('renvoie un joueur connecté de /connexion vers l’accueil', async () => {
      simulerApi({ '/api/moi': () => json(ALICE) })

      afficher('/connexion')

      expect(
        await screen.findByText('Connecté en tant que Alice.'),
      ).toBeInTheDocument()
    })

    it('renvoie une adresse inconnue vers la connexion', async () => {
      simulerApi({ '/api/moi': NON_CONNECTE })

      afficher('/nimporte-quoi')

      expect(
        await screen.findByRole('heading', { name: 'Connexion' }),
      ).toBeInTheDocument()
    })

    it('prévient quand le serveur ne répond pas', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('réseau')))

      afficher('/')

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Serveur injoignable',
      )
    })
  })

  describe('connexion', () => {
    it('connecte le joueur et l’amène à l’accueil', async () => {
      const fauxFetch = simulerApi({
        '/api/moi': NON_CONNECTE,
        '/api/connexion': () => json(ALICE),
      })
      afficher('/connexion')
      await screen.findByRole('heading', { name: 'Connexion' })

      remplir('alice', 'mon mot de passe')
      fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }))

      expect(
        await screen.findByText('Connecté en tant que Alice.'),
      ).toBeInTheDocument()
      expect(fauxFetch).toHaveBeenCalledWith(
        '/api/connexion',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            username: 'alice',
            password: 'mon mot de passe',
          }),
        }),
      )
    })

    it('affiche le message de l’API quand les identifiants sont faux', async () => {
      simulerApi({
        '/api/moi': NON_CONNECTE,
        '/api/connexion': () =>
          json({ detail: 'Pseudo ou mot de passe incorrect' }, 401),
      })
      afficher('/connexion')
      await screen.findByRole('heading', { name: 'Connexion' })

      remplir('alice', 'mauvais')
      fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }))

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Pseudo ou mot de passe incorrect',
      )
      // Le joueur reste sur le formulaire, avec son pseudo déjà rempli.
      expect(screen.getByLabelText('Pseudo')).toHaveValue('alice')
    })

    it('mène à l’inscription par un lien', async () => {
      simulerApi({ '/api/moi': NON_CONNECTE })
      afficher('/connexion')

      fireEvent.click(
        await screen.findByRole('link', { name: 'Créer un compte' }),
      )

      expect(
        screen.getByRole('heading', { name: 'Créer un compte' }),
      ).toBeInTheDocument()
    })
  })

  describe('inscription', () => {
    it('crée le compte et connecte directement le joueur', async () => {
      simulerApi({
        '/api/moi': NON_CONNECTE,
        '/api/inscription': () => json(ALICE, 201),
      })
      afficher('/inscription')
      await screen.findByRole('heading', { name: 'Créer un compte' })

      remplir('Alice', 'douze caractères')
      fireEvent.click(screen.getByRole('button', { name: 'Créer mon compte' }))

      expect(
        await screen.findByText('Connecté en tant que Alice.'),
      ).toBeInTheDocument()
    })

    it('prévient quand le pseudo est déjà pris', async () => {
      simulerApi({
        '/api/moi': NON_CONNECTE,
        '/api/inscription': () =>
          json({ detail: 'Ce pseudo est déjà pris' }, 409),
      })
      afficher('/inscription')
      await screen.findByRole('heading', { name: 'Créer un compte' })

      remplir('Alice', 'douze caractères')
      fireEvent.click(screen.getByRole('button', { name: 'Créer mon compte' }))

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Ce pseudo est déjà pris',
      )
    })

    it('signale sous les champs un pseudo et un mot de passe invalides, sans appeler l’API', async () => {
      const fauxFetch = simulerApi({ '/api/moi': NON_CONNECTE })
      afficher('/inscription')
      await screen.findByRole('heading', { name: 'Créer un compte' })

      remplir('élise', 'court')
      fireEvent.click(screen.getByRole('button', { name: 'Créer mon compte' }))

      // toHaveAccessibleDescription : le texte relié au champ par aria-describedby.
      const pseudo = screen.getByLabelText('Pseudo')
      expect(pseudo).toHaveAttribute('aria-invalid', 'true')
      expect(pseudo).toHaveAccessibleDescription(
        '3 à 20 caractères : lettres sans accent, chiffres, _ et -',
      )
      expect(screen.getByLabelText('Mot de passe')).toHaveAccessibleDescription(
        '12 caractères minimum (il en a 5).',
      )
      expect(fauxFetch).not.toHaveBeenCalledWith(
        '/api/inscription',
        expect.anything(),
      )
    })

    it('n’affiche aucun message avant le premier clic', async () => {
      simulerApi({ '/api/moi': NON_CONNECTE })
      afficher('/inscription')
      await screen.findByRole('heading', { name: 'Créer un compte' })

      remplir('a', 'court')

      expect(screen.getByLabelText('Pseudo')).not.toHaveAccessibleDescription()
      expect(
        screen.getByLabelText('Mot de passe'),
      ).not.toHaveAccessibleDescription()
    })

    it('ne met à jour les messages qu’au clic suivant', async () => {
      simulerApi({
        '/api/moi': NON_CONNECTE,
        '/api/inscription': () => json(ALICE, 201),
      })
      afficher('/inscription')
      await screen.findByRole('heading', { name: 'Créer un compte' })
      remplir('a', 'douze caractères')
      fireEvent.click(screen.getByRole('button', { name: 'Créer mon compte' }))

      fireEvent.change(screen.getByLabelText('Pseudo'), {
        target: { value: 'Alice' },
      })

      // Corrigé mais pas encore renvoyé : le message reste.
      expect(screen.getByLabelText('Pseudo')).toHaveAttribute(
        'aria-invalid',
        'true',
      )

      fireEvent.click(screen.getByRole('button', { name: 'Créer mon compte' }))

      expect(
        await screen.findByText('Connecté en tant que Alice.'),
      ).toBeInTheDocument()
    })

    it('n’applique pas ces règles à la connexion', async () => {
      const fauxFetch = simulerApi({
        '/api/moi': NON_CONNECTE,
        '/api/connexion': () => json(ALICE),
      })
      afficher('/connexion')
      await screen.findByRole('heading', { name: 'Connexion' })

      // Pseudo trop court et mot de passe de 5 caractères : envoyés quand même, c'est
      // au serveur de dire s'ils sont bons.
      remplir('a', 'court')
      fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }))

      await screen.findByText('Connecté en tant que Alice.')
      expect(fauxFetch).toHaveBeenCalledWith(
        '/api/connexion',
        expect.objectContaining({ method: 'POST' }),
      )
    })
  })

  describe('erreurs', () => {
    it('demande de remplir les champs vides', async () => {
      simulerApi({ '/api/moi': NON_CONNECTE })
      afficher('/connexion')
      await screen.findByRole('heading', { name: 'Connexion' })

      fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }))

      expect(screen.getByLabelText('Pseudo')).toHaveAccessibleDescription(
        'Indique ton pseudo.',
      )
      expect(screen.getByLabelText('Mot de passe')).toHaveAccessibleDescription(
        'Indique ton mot de passe.',
      )
    })

    it('efface l’erreur en passant de la connexion à l’inscription', async () => {
      simulerApi({
        '/api/moi': NON_CONNECTE,
        '/api/connexion': () =>
          json({ detail: 'Pseudo ou mot de passe incorrect' }, 401),
      })
      afficher('/connexion')
      await screen.findByRole('heading', { name: 'Connexion' })
      remplir('alice', 'mauvais')
      fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }))
      await screen.findByRole('alert')

      fireEvent.click(screen.getByRole('link', { name: 'Créer un compte' }))

      expect(
        screen.getByRole('heading', { name: 'Créer un compte' }),
      ).toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(screen.getByLabelText('Pseudo')).toHaveValue('')
    })

    it('dit que le problème vient du serveur quand il plante', async () => {
      simulerApi({
        '/api/moi': NON_CONNECTE,
        // Ce que renvoie FastAPI sur une exception non gérée : du texte, pas du JSON.
        '/api/connexion': () =>
          new Response('Internal Server Error', { status: 500 }),
      })
      afficher('/connexion')
      await screen.findByRole('heading', { name: 'Connexion' })

      remplir('alice', 'mon mot de passe')
      fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }))

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Le serveur a rencontré un problème',
      )
    })
  })

  describe('déconnexion', () => {
    it('ramène à la page de connexion', async () => {
      const fauxFetch = simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/deconnexion': () => new Response(null, { status: 204 }),
      })
      afficher('/')

      fireEvent.click(
        await screen.findByRole('button', { name: 'Déconnexion' }),
      )

      expect(
        await screen.findByRole('heading', { name: 'Connexion' }),
      ).toBeInTheDocument()
      expect(fauxFetch).toHaveBeenCalledWith(
        '/api/deconnexion',
        expect.objectContaining({ method: 'POST' }),
      )
    })
  })
})
