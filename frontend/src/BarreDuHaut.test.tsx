import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { afficher, ALICE, json, simulerApi } from './test/outils'

// Heure fixe, à la seconde ronde (l'en-tête HTTP Date n'a pas de millisecondes).
const T0 = new Date('2026-12-05T12:00:00Z')
const SECONDE = 1000
const MINUTE = 60 * SECONDE

/** L'heure actuelle (fausse horloge), arrondie à la seconde : l'heure d'un faux serveur.
 * L'en-tête HTTP Date n'a pas de millisecondes : avec une heure non ronde, le décalage
 * d'horloge calculé par le front serait faux de quelques ms, et un compte à rebours
 * afficherait 1:00:01 au lieu de 1:00:00. */
const maintenantArrondi = () =>
  new Date(Math.floor(Date.now() / SECONDE) * SECONDE)

/** Réponse de GET /api/boosters : `stock` boosters, le prochain dans `dans` ms. */
function reponseStock(stock: number, dans: number | null, serveur = T0) {
  return () =>
    json(
      {
        stock,
        prochaine_recharge:
          dans === null
            ? null
            : new Date(serveur.getTime() + dans).toISOString(),
      },
      200,
      { Date: serveur.toUTCString() },
    )
}

/** Le compteur de boosters : un bouton nommé « 12 boosters » (son aria-label). Le nom
 * entier, pour ne pas attraper le bouton « Ouvrir un booster » de l'accueil. */
const compteur = () => screen.findByRole('button', { name: /^\d+ boosters?$/ })

/** Clique sur le compteur et renvoie la popup qu'il ouvre. */
async function ouvrirPopup() {
  fireEvent.click(await compteur())
  // La popup n'a pas de rôle : on la retrouve par l'id que désigne aria-controls.
  const id = (await compteur()).getAttribute('aria-controls') ?? ''
  const popup = document.getElementById(id)
  expect(popup).not.toBeNull()
  return popup as HTMLElement
}

describe('barre du haut', () => {
  beforeEach(() => {
    // Fausse horloge figée : le temps n'avance que par vi.advanceTimersByTime ou par les
    // findBy… (voir src/test/setup.ts). Jamais avec le temps réel : un compte à rebours
    // affiche donc toujours la même valeur, quelle que soit la vitesse de la machine.
    vi.useFakeTimers({ now: T0 })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  describe('compteur de boosters', () => {
    it('affiche le nombre de boosters, sans le temps', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/boosters': reponseStock(12, 23 * MINUTE + 41 * SECONDE),
      })

      afficher('/')

      const bouton = await compteur()
      // Nom lu par un lecteur d'écran : « 12 boosters ». À l'écran : « 12 » seul.
      expect(bouton).toHaveAccessibleName('12 boosters')
      expect(bouton).toHaveTextContent(/^12$/)
      expect(bouton).toHaveAttribute('aria-expanded', 'false')
    })

    it('écrit « booster » au singulier', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/boosters': reponseStock(1, 30 * MINUTE),
      })

      afficher('/')

      expect(await compteur()).toHaveAccessibleName('1 booster')
    })

    it('affiche le temps avant le prochain booster au clic', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/boosters': reponseStock(12, 23 * MINUTE + 41 * SECONDE),
      })
      afficher('/')

      const popup = await ouvrirPopup()

      expect(popup).toHaveTextContent('Prochain booster dans 23:41')
      expect(await compteur()).toHaveAttribute('aria-expanded', 'true')
    })

    it('fait avancer le compte à rebours', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/boosters': reponseStock(12, 23 * MINUTE + 41 * SECONDE),
      })
      afficher('/')
      const popup = await ouvrirPopup()

      // act : laisse React appliquer les mises à jour déclenchées par les minuteurs.
      act(() => {
        vi.advanceTimersByTime(2 * SECONDE)
      })

      expect(popup).toHaveTextContent('23:39')
    })

    it('dit « stock plein » sans compte à rebours', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/boosters': reponseStock(48, null),
      })
      afficher('/')

      const popup = await ouvrirPopup()

      expect(popup).toHaveTextContent(/^Stock plein$/)
    })

    it('compte le temps sur l’horloge du navigateur, pas sur celle du serveur', async () => {
      // Le serveur avance de 5 minutes : son « dans 10 minutes » reste 10:00 ici.
      const serveur = new Date(T0.getTime() + 5 * MINUTE)
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/boosters': reponseStock(12, 10 * MINUTE, serveur),
      })
      afficher('/')

      const popup = await ouvrirPopup()

      expect(popup).toHaveTextContent('Prochain booster dans 10:00')
    })

    it('se referme au second clic sur le compteur', async () => {
      simulerApi({ '/api/moi': () => json(ALICE) })
      afficher('/')
      const popup = await ouvrirPopup()

      fireEvent.click(await compteur())

      expect(popup).not.toBeInTheDocument()
      expect(await compteur()).toHaveAttribute('aria-expanded', 'false')
    })

    it('se referme au clic ailleurs dans la page', async () => {
      simulerApi({ '/api/moi': () => json(ALICE) })
      afficher('/')
      const popup = await ouvrirPopup()

      fireEvent.pointerDown(
        screen.getByRole('heading', { name: 'Tes boosters' }),
      )

      expect(popup).not.toBeInTheDocument()
    })

    it('reste ouverte au clic dans la popup elle-même', async () => {
      simulerApi({ '/api/moi': () => json(ALICE) })
      afficher('/')
      const popup = await ouvrirPopup()

      fireEvent.pointerDown(popup)

      expect(popup).toBeInTheDocument()
    })

    it('se referme avec la touche Échap', async () => {
      simulerApi({ '/api/moi': () => json(ALICE) })
      afficher('/')
      const popup = await ouvrirPopup()

      fireEvent.keyDown(document, { key: 'Escape' })

      expect(popup).not.toBeInTheDocument()
    })

    it('redemande le stock au serveur quand le prochain booster arrive', async () => {
      // 1er appel : 3 boosters, le prochain dans 10 s. 2e appel : 4 boosters.
      let appels = 0
      const fauxFetch = simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/boosters': () => {
          appels += 1
          return appels === 1
            ? reponseStock(3, 10 * SECONDE)()
            : reponseStock(4, MINUTE, maintenantArrondi())()
        },
      })
      afficher('/')
      expect(await compteur()).toHaveAccessibleName('3 boosters')

      act(() => {
        vi.advanceTimersByTime(12 * SECONDE)
      })

      // findByRole attend un bouton nommé « 4 boosters » : la réponse du second appel
      // arrive un peu après le saut dans le temps. (Attendre le compteur puis vérifier
      // son nom échouerait : il existe déjà, avec « 3 boosters ».)
      expect(
        await screen.findByRole('button', { name: '4 boosters' }),
      ).toBeInTheDocument()
      expect(
        fauxFetch.mock.calls.filter(([url]) => url === '/api/boosters'),
      ).toHaveLength(2)
    })

    it('met à jour la popup ouverte quand le stock change', async () => {
      // 1er appel : prochain dans 10 s. 2e appel (après la recharge) : dans 1 h.
      let appels = 0
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/boosters': () => {
          appels += 1
          return appels === 1
            ? reponseStock(3, 10 * SECONDE)()
            : reponseStock(4, 60 * MINUTE, maintenantArrondi())()
        },
      })
      afficher('/')
      const popup = await ouvrirPopup()

      act(() => {
        vi.advanceTimersByTime(12 * SECONDE)
      })
      await screen.findByRole('button', { name: '4 boosters' })

      // La popup est remontée (key) : c'est une nouvelle, toujours ouverte. On la
      // retrouve par son id (l'accueil affiche lui aussi « Prochain booster dans »).
      expect(popup).not.toBeInTheDocument()
      const id = (await compteur()).getAttribute('aria-controls') ?? ''
      expect(document.getElementById(id)).toHaveTextContent(
        'Prochain booster dans 1:00:00',
      )
    })

    it('ne redemande rien quand le stock est plein', async () => {
      const fauxFetch = simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/boosters': reponseStock(48, null),
      })
      afficher('/')
      await compteur()

      act(() => {
        vi.advanceTimersByTime(3 * 60 * MINUTE)
      })

      expect(
        fauxFetch.mock.calls.filter(([url]) => url === '/api/boosters'),
      ).toHaveLength(1)
    })

    it('prévient quand le stock n’a pas pu être chargé', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/boosters': () => json({ detail: 'Erreur' }, 500),
      })

      afficher('/')

      expect(
        await screen.findByText('Boosters indisponibles'),
      ).toBeInTheDocument()
    })
  })

  describe('navigation', () => {
    it('marque l’onglet de la page en cours', async () => {
      simulerApi({ '/api/moi': () => json(ALICE) })

      afficher('/')

      expect(
        await screen.findByRole('link', { name: 'Accueil' }),
      ).toHaveAttribute('aria-current', 'page')
    })

    it('ouvre et ferme le menu sur téléphone', async () => {
      simulerApi({ '/api/moi': () => json(ALICE) })
      afficher('/')
      const bouton = await screen.findByRole('button', { name: 'Menu' })
      expect(bouton).toHaveAttribute('aria-expanded', 'false')

      fireEvent.click(bouton)
      expect(bouton).toHaveAttribute('aria-expanded', 'true')

      // Choisir un onglet referme le menu.
      fireEvent.click(screen.getByRole('link', { name: 'Accueil' }))
      expect(bouton).toHaveAttribute('aria-expanded', 'false')
    })

    it('range la déconnexion dans le menu (replié sur téléphone)', async () => {
      simulerApi({ '/api/moi': () => json(ALICE) })
      afficher('/')

      // jsdom n'applique pas le CSS de Tailwind : on ne peut pas tester « caché sur
      // téléphone ». On vérifie la cause : le bouton est DANS le menu, que « Menu » replie.
      const menu = await screen.findByRole('navigation', {
        name: 'Navigation principale',
      })
      const bouton = within(menu).getByRole('button', {
        name: 'Se déconnecter',
      })
      // Son nom vient de son texte (caché à l'écran sur ordinateur, mais lu par les
      // lecteurs d'écran). Et un seul bouton sert au téléphone comme à l'ordinateur.
      expect(bouton).toHaveTextContent('Se déconnecter')
      expect(
        screen.getAllByRole('button', { name: 'Se déconnecter' }),
      ).toHaveLength(1)
    })

    it('affiche l’erreur quand la déconnexion échoue', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        // Un plantage du serveur : FastAPI répond en texte brut, sans « detail ».
        '/api/deconnexion': () =>
          new Response('Internal Server Error', { status: 500 }),
      })
      afficher('/')

      fireEvent.click(
        await screen.findByRole('button', { name: 'Se déconnecter' }),
      )

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Le serveur a rencontré un problème',
      )
      // Toujours connecté : la barre est encore là.
      expect(
        screen.getByRole('button', { name: 'Se déconnecter' }),
      ).toBeInTheDocument()
    })
  })
})
