import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GrosseCarteJson } from './api'
import { afficher, ALICE, json, simulerApi } from './test/outils'

// Heure fixe, à la seconde ronde (l'en-tête HTTP Date n'a pas de millisecondes).
const T0 = new Date('2026-12-05T12:00:00Z')
const SECONDE = 1000
const MINUTE = 60 * SECONDE
const HEURE = 60 * MINUTE

/** Réponse de GET /api/boosters : `stock` boosters, le prochain dans `dans` ms. */
function reponseStock(stock: number, dans: number | null) {
  return () =>
    json(
      {
        stock,
        prochaine_recharge:
          dans === null ? null : new Date(T0.getTime() + dans).toISOString(),
      },
      200,
      { Date: T0.toUTCString() },
    )
}

/** Une grosse carte de l'API, tirée il y a `ilYA` ms. */
function grosseCarte(
  ilYA: number,
  changements: Partial<GrosseCarteJson> = {},
): GrosseCarteJson {
  return {
    card_id: 42,
    number: '42',
    name: 'Carte 42',
    rarity: 'EPIC',
    variant: 'standard',
    image_thumb: 'thumb/42.webp',
    username: 'Bob',
    obtained_at: new Date(T0.getTime() - ilYA).toISOString(),
    ...changements,
  }
}

/** Réponse de GET /api/cartes/dernieres. */
function reponseDernieres(cartes: GrosseCarteJson[]) {
  return () => json(cartes, 200, { Date: T0.toUTCString() })
}

const blocBoosters = () => screen.findByRole('region', { name: 'Tes boosters' })
const blocDernieres = () =>
  screen.findByRole('region', { name: 'Dernières grosses cartes' })
const blocChances = () =>
  screen.findByRole('complementary', { name: 'Chance par booster normal' })

/** Réponse de GET /api/cartes/chances. */
function reponseChances(
  cinquieme: { rarity: string; chance: number }[],
  restantes = 12,
  total = 25,
) {
  return () =>
    json({
      cinquieme_carte: cinquieme,
      epiques_non_tirees: restantes,
      epiques_total: total,
    })
}

const TAUX_DU_JEU = [
  { rarity: 'COMMON', chance: 0.74 },
  { rarity: 'SPE', chance: 0.05 },
  { rarity: 'RARE', chance: 0.2 },
  { rarity: 'EPIC', chance: 0.01 },
]

describe('accueil', () => {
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

  describe('tes boosters', () => {
    it('affiche le stock et le compte à rebours', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/boosters': reponseStock(12, 23 * MINUTE + 41 * SECONDE),
      })

      afficher('/')

      const bloc = await blocBoosters()
      // Le nombre et le mot sont dans deux <span> : on vérifie le texte du bloc entier.
      await within(bloc).findByText('disponibles')
      expect(bloc).toHaveTextContent('12 disponibles')
      expect(
        within(bloc).getByText(/^Prochain booster dans/),
      ).toHaveTextContent('Prochain booster dans 23:41')
    })

    it('fait avancer le compte à rebours', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/boosters': reponseStock(12, 23 * MINUTE + 41 * SECONDE),
      })
      afficher('/')
      const recharge = await within(await blocBoosters()).findByText(
        /^Prochain booster dans/,
      )

      act(() => {
        vi.advanceTimersByTime(2 * SECONDE)
      })

      expect(recharge).toHaveTextContent('23:39')
    })

    it('écrit « disponible » au singulier', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/boosters': reponseStock(1, 30 * MINUTE),
      })

      afficher('/')

      const bloc = await blocBoosters()
      await within(bloc).findByText('disponible')
      expect(bloc).toHaveTextContent('1 disponible')
      expect(bloc).not.toHaveTextContent('disponibles')
    })

    it('dit « stock plein » sans compte à rebours', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/boosters': reponseStock(48, null),
      })

      afficher('/')

      const bloc = await blocBoosters()
      expect(await within(bloc).findByText('Stock plein')).toBeInTheDocument()
      expect(within(bloc).queryByText(/Prochain booster/)).toBeNull()
    })

    it('mène à la page d’ouverture sans rien ouvrir', async () => {
      const fauxFetch = simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/boosters': reponseStock(12, 30 * MINUTE),
      })
      afficher('/')

      const lien = await screen.findByRole('link', {
        name: 'Ouvrir un booster',
      })
      expect(lien).toHaveAttribute('href', '/ouverture')
      fireEvent.click(lien)

      // C'est la page d'ouverture qui ouvre le booster (6.4) : l'accueil n'appelle pas
      // POST /api/boosters/open.
      const urls = fauxFetch.mock.calls.map(([url]) => url)
      expect(urls).not.toContain('/api/boosters/open')
    })

    it('désactive le bouton quand il n’y a plus de booster', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/boosters': reponseStock(0, 45 * MINUTE),
      })

      afficher('/')

      const bloc = await blocBoosters()
      await within(bloc).findByText('disponible')
      expect(bloc).toHaveTextContent('0 disponible')
      expect(
        within(bloc).getByRole('button', { name: 'Ouvrir un booster' }),
      ).toBeDisabled()
      // Plus de lien vers l'ouverture.
      expect(
        within(bloc).queryByRole('link', { name: 'Ouvrir un booster' }),
      ).toBeNull()
    })

    it('prévient quand le stock n’a pas pu être chargé', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/boosters': () => json({ detail: 'Erreur' }, 500),
      })

      afficher('/')

      const bloc = await blocBoosters()
      expect(
        await within(bloc).findByText(/Boosters indisponibles pour l’instant/),
      ).toBeInTheDocument()
      expect(
        within(bloc).getByRole('button', { name: 'Ouvrir un booster' }),
      ).toBeDisabled()
    })

    it('affiche « chargement » tant que le stock n’est pas arrivé', async () => {
      // Une réponse qui n'arrive jamais : le stock reste en cours de chargement.
      const fauxFetch = simulerApi({ '/api/moi': () => json(ALICE) })
      fauxFetch.mockImplementation((url: string) =>
        url === '/api/moi'
          ? Promise.resolve(json(ALICE))
          : new Promise<Response>(() => {}),
      )

      afficher('/')

      const bloc = await blocBoosters()
      expect(within(bloc).getByText('Chargement…')).toBeInTheDocument()
      // Pas de message d'erreur pendant le chargement.
      expect(within(bloc).queryByText(/indisponibles/)).toBeNull()
      expect(
        within(bloc).getByRole('button', { name: 'Ouvrir un booster' }),
      ).toBeDisabled()
    })
  })

  describe('dernières grosses cartes', () => {
    it('dit quand personne n’a encore rien tiré', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/cartes/dernieres': reponseDernieres([]),
      })

      afficher('/')

      expect(
        await within(await blocDernieres()).findByText(
          /Personne n’a encore tiré de rare ni d’épique/,
        ),
      ).toBeInTheDocument()
    })

    it('affiche chaque carte : miniature, nom, rareté, joueur, il y a combien', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/cartes/dernieres': reponseDernieres([
          grosseCarte(5 * MINUTE, {
            name: 'Le Dragon',
            rarity: 'EPIC',
            username: 'Bob',
            image_thumb: 'thumb/7-dragon.webp',
          }),
          grosseCarte(3 * HEURE, {
            card_id: 9,
            name: 'La Licorne',
            rarity: 'RARE',
            username: 'Alice',
          }),
        ]),
      })

      afficher('/')

      const bloc = await blocDernieres()
      const [dragon, licorne] = await within(bloc).findAllByRole('listitem')
      expect(dragon).toHaveTextContent('Le Dragon · Épique')
      expect(dragon).toHaveTextContent('Bob · il y a 5 min')
      // alt="" : image décorative, donc pas de rôle « img » ; on la cherche dans le DOM.
      expect(dragon.querySelector('img')).toHaveAttribute(
        'src',
        '/images/thumb/7-dragon.webp',
      )
      // L'ordre de l'API est gardé (la plus récente d'abord).
      expect(licorne).toHaveTextContent('La Licorne · Rare')
      expect(licorne).toHaveTextContent('Alice · il y a 3 h')
    })

    it('signale un exemplaire unique', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/cartes/dernieres': reponseDernieres([
          grosseCarte(MINUTE, { name: 'Unique au monde', variant: 'unique' }),
          grosseCarte(2 * MINUTE, { card_id: 9, name: 'Ordinaire' }),
        ]),
      })

      afficher('/')

      const [unique, ordinaire] = await within(
        await blocDernieres(),
      ).findAllByRole('listitem')
      expect(within(unique).getByText('Unique')).toBeInTheDocument()
      expect(within(ordinaire).queryByText('Unique')).toBeNull()
    })

    it('fait avancer le « il y a » avec le temps', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/cartes/dernieres': reponseDernieres([grosseCarte(30 * SECONDE)]),
      })
      afficher('/')
      const [carte] = await within(await blocDernieres()).findAllByRole(
        'listitem',
      )
      expect(carte).toHaveTextContent('à l’instant')

      act(() => {
        vi.advanceTimersByTime(2 * MINUTE)
      })

      expect(carte).toHaveTextContent('il y a 2 min')
    })

    it('affiche l’erreur quand l’API échoue', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/cartes/dernieres': () =>
          new Response('Internal Server Error', { status: 500 }),
      })

      afficher('/')

      expect(
        await within(await blocDernieres()).findByRole('alert'),
      ).toHaveTextContent('Le serveur a rencontré un problème')
    })

    it('n’empêche pas d’ouvrir un booster quand elle échoue', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/boosters': reponseStock(12, 30 * MINUTE),
        '/api/cartes/dernieres': () => json({ detail: 'Erreur' }, 500),
      })

      afficher('/')

      expect(
        await screen.findByRole('link', { name: 'Ouvrir un booster' }),
      ).toBeInTheDocument()
    })
  })

  describe('chances de la 5e carte', () => {
    it('affiche chaque rareté dans l’ordre, avec son pourcentage', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/cartes/chances': reponseChances(TAUX_DU_JEU),
      })

      afficher('/')

      const lignes = await within(await blocChances()).findAllByRole('listitem')
      // Intl écrit « 74 % » avec une espace insécable fine (U+202F) : \s la reconnaît,
      // on la remplace par une espace ordinaire pour comparer.
      expect(
        lignes.map((ligne) => ligne.textContent.replace(/\s/g, ' ')),
      ).toEqual(['Classique74 %', 'Spé5 %', 'Rare20 %', 'Épique1 %'])
    })

    it('écrit les pourcentages à la française, décimales comprises', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/cartes/chances': reponseChances([
          { rarity: 'COMMON', chance: 0.9917 },
          { rarity: 'RARE', chance: 0.005 },
          { rarity: 'EPIC', chance: 0.0033 },
        ]),
      })

      afficher('/')

      const bloc = await blocChances()
      expect(await within(bloc).findByText('99,17 %')).toBeInTheDocument()
      expect(within(bloc).getByText('0,5 %')).toBeInTheDocument()
      expect(within(bloc).getByText('0,33 %')).toBeInTheDocument()
    })

    it('n’affiche que les raretés renvoyées par l’API', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/cartes/chances': reponseChances([
          { rarity: 'RARE', chance: 0.85 },
          { rarity: 'EPIC', chance: 0.15 },
        ]),
      })

      afficher('/')

      const bloc = await blocChances()
      expect(await within(bloc).findAllByRole('listitem')).toHaveLength(2)
      expect(within(bloc).queryByText('Classique')).toBeNull()
    })

    it('donne à chaque barre la longueur de son pourcentage', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/cartes/chances': reponseChances(TAUX_DU_JEU),
      })

      afficher('/')

      const lignes = await within(await blocChances()).findAllByRole('listitem')
      // La barre est décorative (aria-hidden) : on la cherche par son attribut style.
      const largeurs = lignes.map(
        (ligne) => ligne.querySelector<HTMLElement>('[style]')?.style.width,
      )
      expect(largeurs).toEqual(['74%', '5%', '20%', '1%'])
    })

    it('compte les épiques jamais tirées', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/cartes/chances': reponseChances(TAUX_DU_JEU, 12, 25),
      })

      afficher('/')

      const bloc = await blocChances()
      expect(
        await within(bloc).findByText(/épiques jamais tirées/),
      ).toHaveTextContent(/^12 épiques jamais tirées$/)
    })

    it('accorde au singulier quand il ne reste qu’une épique', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/cartes/chances': reponseChances(TAUX_DU_JEU, 1, 25),
      })

      afficher('/')

      expect(
        await within(await blocChances()).findByText(/épique jamais tirée/),
      ).toHaveTextContent(/^1 épique jamais tirée$/)
    })

    it('le dit quand toutes les épiques ont été tirées', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/cartes/chances': reponseChances(TAUX_DU_JEU, 0, 25),
      })

      afficher('/')

      const bloc = await blocChances()
      expect(
        await within(bloc).findByText('Toutes les épiques ont été tirées'),
      ).toBeInTheDocument()
      expect(within(bloc).queryByText(/jamais tirée/)).toBeNull()
    })

    it('affiche « chargement » tant que la réponse n’est pas arrivée', async () => {
      const fauxFetch = simulerApi({ '/api/moi': () => json(ALICE) })
      fauxFetch.mockImplementation((url: string) =>
        url === '/api/moi'
          ? Promise.resolve(json(ALICE))
          : new Promise<Response>(() => {}),
      )

      afficher('/')

      const bloc = await blocChances()
      expect(within(bloc).getByText('Chargement…')).toBeInTheDocument()
      expect(within(bloc).queryByRole('listitem')).toBeNull()
    })

    it('affiche l’erreur quand l’API échoue', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/cartes/chances': () =>
          new Response('Internal Server Error', { status: 500 }),
      })

      afficher('/')

      expect(
        await within(await blocChances()).findByRole('alert'),
      ).toHaveTextContent('Le serveur a rencontré un problème')
    })

    it('n’empêche pas d’ouvrir un booster quand elle échoue', async () => {
      simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/boosters': reponseStock(12, 30 * MINUTE),
        '/api/cartes/chances': () => json({ detail: 'Erreur' }, 500),
      })

      afficher('/')

      expect(
        await screen.findByRole('link', { name: 'Ouvrir un booster' }),
      ).toBeInTheDocument()
    })

    it('n’interroge l’API qu’une fois, même quand la page se réaffiche', async () => {
      const fauxFetch = simulerApi({
        '/api/moi': () => json(ALICE),
        '/api/cartes/chances': reponseChances(TAUX_DU_JEU),
      })
      afficher('/')
      await within(await blocChances()).findAllByRole('listitem')

      // Le compte à rebours réaffiche la page chaque seconde.
      act(() => {
        vi.advanceTimersByTime(5 * SECONDE)
      })

      const appels = fauxFetch.mock.calls.filter(
        ([url]) => url === '/api/cartes/chances',
      )
      expect(appels).toHaveLength(1)
    })
  })
})
