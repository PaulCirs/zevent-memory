import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OuvertureJson } from './api'
import { DUREE_DECOUPE, DUREE_OUVERTURE, DUREE_SORTIE } from './Ouverture'
import {
  afficher,
  ALICE,
  json,
  simulerApi,
  type FausseApi,
} from './test/outils'

// Heure fixe, à la seconde ronde (l'en-tête HTTP Date n'a pas de millisecondes).
const T0 = new Date('2026-12-05T12:00:00Z')
const SECONDE = 1000
const MINUTE = 60 * SECONDE
const URL_OUVERTURE = '/api/boosters/open'

/** Largeur du booster dans les tests, en px. jsdom ne calcule aucune mise en page (tout y
 * mesure 0) : on la fixe (beforeEach). C'est la distance à glisser pour tout découper. */
const LARGEUR_BOOSTER = 200

/** Réponse de GET /api/boosters : `stock` boosters, le prochain dans `dans` ms. */
function reponseStock(stock: number, dans: number | null = 10 * MINUTE) {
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

type CarteJson = OuvertureJson['cartes'][number]

// Des noms faciles à repérer, un par position.
const NOMS = ['Aurore', 'Brume', 'Comète', 'Dune', 'Éclipse']

/** La carte de la position 1 à 5 d'un booster, classique par défaut. */
function carte(
  position: number,
  changements: Partial<CarteJson> = {},
): CarteJson {
  return {
    position,
    card_id: position * 10,
    number: String(position * 10),
    name: NOMS[position - 1],
    rarity: 'COMMON',
    variant: 'standard',
    image_large: `large/${String(position)}.webp`,
    image_thumb: `thumb/${String(position)}.webp`,
    nouvelle: false,
    ...changements,
  }
}

/** Un booster normal de 5 cartes : la 5e est une épique, nouvelle. */
const CARTES_PAR_DEFAUT = [
  carte(1),
  carte(2, { nouvelle: true }),
  carte(3),
  carte(4),
  carte(5, { rarity: 'EPIC', nouvelle: true }),
]

/** Réponse de POST /api/boosters/open. */
function reponseOuverture({
  type = 'normal',
  cartes = CARTES_PAR_DEFAUT,
  stock = 23,
}: {
  type?: 'normal' | 'golden'
  cartes?: CarteJson[]
  stock?: number
} = {}) {
  return () =>
    json(
      {
        type_booster: type,
        cartes,
        stock,
        prochaine_recharge: new Date(T0.getTime() + 10 * MINUTE).toISOString(),
      } satisfies OuvertureJson,
      200,
      { Date: T0.toUTCString() },
    )
}

/** Affiche /ouverture pour Alice, avec 24 boosters et une ouverture qui réussit, sauf
 * si le test change ces réponses. */
function afficherOuverture(api: FausseApi = {}) {
  const fauxFetch = simulerApi({
    '/api/moi': () => json(ALICE),
    '/api/boosters': reponseStock(24),
    [URL_OUVERTURE]: reponseOuverture(),
    ...api,
  })
  afficher('/ouverture')
  return fauxFetch
}

/** Nombre d'ouvertures demandées au serveur. */
function nombreOuvertures(fauxFetch: ReturnType<typeof simulerApi>) {
  return fauxFetch.mock.calls.filter(([url]) => url === URL_OUVERTURE).length
}

/** Le bouton d'ouverture, une fois le stock chargé (il est désactivé avant). */
async function boutonOuvrir() {
  const bouton = await screen.findByRole('button', {
    name: 'Ouvrir le booster',
  })
  // Le stock arrive après le premier affichage : on attend que le bouton soit actif.
  await vi.waitFor(() => {
    expect(bouton).toBeEnabled()
  })
  return bouton
}

/** Fait sauter le temps de l'animation d'ouverture (et laisse les promesses se finir). */
async function finirAnimation() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(DUREE_OUVERTURE)
  })
}

/** Ouvre un booster avec le bouton et attend la 1re carte. */
async function ouvrir() {
  fireEvent.click(await boutonOuvrir())
  await finirAnimation()
  await screen.findByText('Carte 1 sur 5')
}

/** Glisse sur le booster de `dx` pixels (négatif : vers la gauche), puis relâche.
 * Comme un vrai navigateur, envoie ensuite le « click » qui suit tout relâchement. */
function glisser(dx: number) {
  const booster = screen.getByTestId('booster')
  fireEvent.pointerDown(booster, { clientX: 200, pointerId: 1 })
  fireEvent.pointerMove(booster, { clientX: 200 + dx / 2, pointerId: 1 })
  fireEvent.pointerMove(booster, { clientX: 200 + dx, pointerId: 1 })
  fireEvent.pointerUp(booster, { clientX: 200 + dx, pointerId: 1 })
  fireEvent.click(booster)
}

const carteAffichee = () =>
  screen.getByRole('region', { name: 'Révélation des cartes' })

/** Clique sur un bouton qui change de carte, et fait sauter le temps de l'animation de
 * sortie : la carte suivante est alors affichée. */
function passer(nom: string) {
  fireEvent.click(screen.getByRole('button', { name: nom }))
  act(() => {
    vi.advanceTimersByTime(DUREE_SORTIE)
  })
}

/** Saute à la dernière carte (face cachée) et la retourne. */
function retournerDerniereCarte() {
  passer('Dernière carte')
  fireEvent.click(screen.getByRole('button', { name: 'Retourner la carte' }))
}

describe('ouverture', () => {
  beforeEach(() => {
    // Fausse horloge figée : le temps n'avance que par vi.advanceTimersByTime ou par les
    // findBy… (voir src/test/setup.ts). Jamais avec le temps réel : un compte à rebours
    // affiche donc toujours la même valeur, quelle que soit la vitesse de la machine.
    vi.useFakeTimers({ now: T0 })
    // Tout élément mesure LARGEUR_BOOSTER de large : c'est le booster qui nous intéresse.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: LARGEUR_BOOSTER,
    } as DOMRect)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  describe('booster fermé', () => {
    it('affiche le booster fermé sans rien dépenser', async () => {
      // C'est aussi ce qui se passe quand on recharge la page (F5).
      const fauxFetch = afficherOuverture()

      await boutonOuvrir()

      expect(
        screen.getByText(
          'Clique sur le booster ou fais-le glisser pour l’ouvrir.',
        ),
      ).toBeInTheDocument()
      expect(nombreOuvertures(fauxFetch)).toBe(0)
    })

    it('ouvre avec le bouton, et ne montre les cartes qu’après l’animation', async () => {
      const fauxFetch = afficherOuverture()
      const bouton = await boutonOuvrir()

      fireEvent.click(bouton)

      // Pendant l'animation : la requête est partie, le bouton a disparu.
      expect(nombreOuvertures(fauxFetch)).toBe(1)
      expect(bouton).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Ouvrir le booster' }),
      ).not.toBeInTheDocument()
      expect(screen.getByTestId('booster')).toHaveClass('booster-s-ouvre')
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DUREE_OUVERTURE - 100)
      })
      expect(screen.queryByText('Carte 1 sur 5')).not.toBeInTheDocument()

      await act(async () => {
        await vi.advanceTimersByTimeAsync(100)
      })

      expect(await screen.findByText('Carte 1 sur 5')).toBeInTheDocument()
      expect(within(carteAffichee()).getByText('Aurore')).toBeInTheDocument()
    })

    it('le booster s’ouvre par le haut : deux morceaux, et des cartes dedans', async () => {
      afficherOuverture()
      const bouton = await boutonOuvrir()
      const booster = screen.getByTestId('booster')

      // Fermé : les morceaux et la pile sont là, sans animation.
      const morceaux = [
        '.booster-haut',
        '.booster-bas',
        '.booster-decoupe',
        '.booster-cartes',
      ].map((selecteur) => booster.querySelector(selecteur))
      for (const morceau of morceaux) {
        expect(morceau).not.toBeNull()
      }
      // Une pile de 3 dos de carte, cachée dans le booster.
      expect(booster.querySelector('.booster-cartes')?.children).toHaveLength(3)
      expect(booster).not.toHaveClass('booster-s-ouvre')

      fireEvent.click(bouton)

      // L'ouverture déclenche les animations de tous les morceaux d'un coup (effets.css).
      expect(booster).toHaveClass('booster-s-ouvre')
    })

    it('ouvre au clic sur le booster', async () => {
      const fauxFetch = afficherOuverture()
      await boutonOuvrir()

      fireEvent.click(screen.getByTestId('booster'))
      await finirAnimation()

      expect(await screen.findByText('Carte 1 sur 5')).toBeInTheDocument()
      expect(nombreOuvertures(fauxFetch)).toBe(1)
    })

    it.each([
      ['vers la droite', LARGEUR_BOOSTER],
      ['vers la gauche', -LARGEUR_BOOSTER],
    ])(
      'ouvre en glissant %s, une seule fois malgré le clic qui suit',
      async (_sens, dx) => {
        const fauxFetch = afficherOuverture()
        await boutonOuvrir()

        glisser(dx)
        await finirAnimation()

        expect(await screen.findByText('Carte 1 sur 5')).toBeInTheDocument()
        expect(nombreOuvertures(fauxFetch)).toBe(1)
      },
    )

    it('n’ouvre pas si le glissement s’arrête avant le seuil', async () => {
      const fauxFetch = afficherOuverture()
      await boutonOuvrir()

      // Assez loin pour ne plus être un clic, pas assez pour ouvrir.
      glisser(LARGEUR_BOOSTER - 1)
      await finirAnimation()

      expect(nombreOuvertures(fauxFetch)).toBe(0)
      expect(
        screen.getByRole('button', { name: 'Ouvrir le booster' }),
      ).toBeEnabled()
    })

    /** La ligne de découpe du booster. */
    const ligneDecoupe = () =>
      screen
        .getByTestId('booster')
        .querySelector<HTMLElement>('.booster-decoupe')

    it('le glissement découpe le booster petit à petit, sans le déplacer', async () => {
      const fauxFetch = afficherOuverture()
      await boutonOuvrir()
      const booster = screen.getByTestId('booster')

      fireEvent.pointerDown(booster, { clientX: 200, pointerId: 1 })
      fireEvent.pointerMove(booster, {
        clientX: 200 + LARGEUR_BOOSTER / 2,
        pointerId: 1,
      })

      // À mi-chemin : la ligne couvre la moitié du booster, en partant de la gauche.
      expect(ligneDecoupe()?.style.transform).toBe('scaleX(0.5)')
      expect(ligneDecoupe()?.style.transformOrigin).toBe('left')
      // Le booster, lui, ne bouge pas : aucun déplacement sur ses morceaux.
      for (const morceau of booster.querySelectorAll<HTMLElement>(
        '.booster-haut, .booster-bas',
      )) {
        expect(morceau.style.transform).toBe('')
      }

      // Vers la gauche : la découpe part du bord droit.
      fireEvent.pointerMove(booster, {
        clientX: 200 - LARGEUR_BOOSTER / 4,
        pointerId: 1,
      })
      expect(ligneDecoupe()?.style.transform).toBe('scaleX(0.25)')
      expect(ligneDecoupe()?.style.transformOrigin).toBe('right')

      // Relâché avant la fin : la découpe se referme, rien n'est ouvert.
      fireEvent.pointerUp(booster, {
        clientX: 200 - LARGEUR_BOOSTER / 4,
        pointerId: 1,
      })
      expect(ligneDecoupe()?.style.transform).toBe('scaleX(0)')
      expect(nombreOuvertures(fauxFetch)).toBe(0)
    })

    it.each([208, 256])(
      'la ligne avance d’autant de pixels que la souris (booster de %i px)',
      async (largeur) => {
        // Les deux largeurs du booster : téléphone (w-52) et ordinateur (w-64).
        vi.spyOn(
          HTMLElement.prototype,
          'getBoundingClientRect',
        ).mockReturnValue({ width: largeur } as DOMRect)
        afficherOuverture()
        await boutonOuvrir()
        const booster = screen.getByTestId('booster')

        fireEvent.pointerDown(booster, { clientX: 100, pointerId: 1 })
        fireEvent.pointerMove(booster, { clientX: 152, pointerId: 1 })

        // 52 px de souris = 52 px de ligne, soit 52 / largeur du booster.
        expect(ligneDecoupe()?.style.transform).toBe(
          `scaleX(${String(52 / largeur)})`,
        )

        // Il faut glisser toute la largeur du booster pour l'ouvrir.
        fireEvent.pointerMove(booster, {
          clientX: 100 + largeur - 1,
          pointerId: 1,
        })
        expect(screen.getByTestId('booster')).not.toHaveClass('booster-s-ouvre')
        fireEvent.pointerMove(booster, { clientX: 100 + largeur, pointerId: 1 })
        expect(screen.getByTestId('booster')).toHaveClass('booster-s-ouvre')
      },
    )

    it('s’ouvre dès que la découpe est complète, sans attendre le relâchement', async () => {
      const fauxFetch = afficherOuverture()
      await boutonOuvrir()
      const booster = screen.getByTestId('booster')

      fireEvent.pointerDown(booster, { clientX: 200, pointerId: 1 })
      fireEvent.pointerMove(booster, {
        clientX: 200 + LARGEUR_BOOSTER,
        pointerId: 1,
      })

      expect(nombreOuvertures(fauxFetch)).toBe(1)
      // La découpe reste complète, et l'animation saute son étape de découpe.
      expect(ligneDecoupe()?.style.transform).toBe('scaleX(1)')
      expect(booster).toHaveClass('booster-s-ouvre', 'booster-deja-decoupe')
      expect(booster).not.toHaveClass('booster-vers-gauche')
      // Le bouton disparaît aussi après une ouverture au glissement.
      expect(
        screen.queryByRole('button', { name: 'Ouvrir le booster' }),
      ).not.toBeInTheDocument()

      // L'animation est donc plus courte d'autant.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DUREE_OUVERTURE - DUREE_DECOUPE)
      })
      expect(await screen.findByText('Carte 1 sur 5')).toBeInTheDocument()
    })

    it('découpé vers la gauche, le haut s’envole à gauche', async () => {
      afficherOuverture()
      await boutonOuvrir()
      const booster = screen.getByTestId('booster')

      fireEvent.pointerDown(booster, { clientX: 400, pointerId: 1 })
      fireEvent.pointerMove(booster, {
        clientX: 400 - LARGEUR_BOOSTER,
        pointerId: 1,
      })

      expect(booster).toHaveClass('booster-deja-decoupe', 'booster-vers-gauche')
    })

    it('ouvert au clic, l’animation commence par la découpe', async () => {
      afficherOuverture()
      fireEvent.click(await boutonOuvrir())

      const booster = screen.getByTestId('booster')
      expect(booster).toHaveClass('booster-s-ouvre')
      expect(booster).not.toHaveClass('booster-deja-decoupe')
      expect(ligneDecoupe()?.style.transform).toBe('scaleX(0)')
    })

    it('après un glissement en erreur, un clic repart d’une découpe vide', async () => {
      afficherOuverture({ [URL_OUVERTURE]: () => json({}, 500) })
      await boutonOuvrir()
      const booster = screen.getByTestId('booster')

      glisser(LARGEUR_BOOSTER)
      // L'erreur ramène le booster fermé, entier.
      await screen.findByRole('alert')
      expect(ligneDecoupe()?.style.transform).toBe('scaleX(0)')

      fireEvent.click(screen.getByRole('button', { name: 'Ouvrir le booster' }))

      expect(booster).toHaveClass('booster-s-ouvre')
      expect(booster).not.toHaveClass('booster-deja-decoupe')
      expect(ligneDecoupe()?.style.transform).toBe('scaleX(0)')
    })

    it('ignore les mouvements d’un autre doigt', async () => {
      const fauxFetch = afficherOuverture()
      await boutonOuvrir()
      const booster = screen.getByTestId('booster')

      fireEvent.pointerDown(booster, { clientX: 200, pointerId: 1 })
      fireEvent.pointerMove(booster, { clientX: 400, pointerId: 2 })
      fireEvent.pointerUp(booster, { clientX: 400, pointerId: 2 })

      expect(nombreOuvertures(fauxFetch)).toBe(0)
    })

    it('un double clic n’ouvre qu’un booster', async () => {
      const fauxFetch = afficherOuverture()
      await boutonOuvrir()
      const booster = screen.getByTestId('booster')

      fireEvent.click(booster)
      fireEvent.click(booster)
      await finirAnimation()

      expect(nombreOuvertures(fauxFetch)).toBe(1)
    })

    it('met à jour le compteur de la barre du haut', async () => {
      afficherOuverture({ [URL_OUVERTURE]: reponseOuverture({ stock: 23 }) })
      expect(
        await screen.findByRole('button', { name: '24 boosters' }),
      ).toBeInTheDocument()

      await ouvrir()

      expect(
        screen.getByRole('button', { name: '23 boosters' }),
      ).toBeInTheDocument()
    })
  })

  describe('sans booster', () => {
    it('grise le booster et donne l’heure du prochain', async () => {
      const fauxFetch = afficherOuverture({
        '/api/boosters': reponseStock(0, 23 * MINUTE + 41 * SECONDE),
      })

      expect(
        await screen.findByText('Plus de booster pour l’instant.'),
      ).toBeInTheDocument()
      const heure = new Date(
        T0.getTime() + 23 * MINUTE + 41 * SECONDE,
      ).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
      expect(screen.getByText(/^Prochain booster à/)).toHaveTextContent(
        `Prochain booster à ${heure}, dans 23:41`,
      )
      expect(screen.getByTestId('booster')).toHaveClass('grayscale')
      expect(
        screen.getByRole('button', { name: 'Ouvrir le booster' }),
      ).toBeDisabled()

      // Ni le clic ni le glissement sur le booster n'ouvrent quoi que ce soit.
      fireEvent.click(screen.getByTestId('booster'))
      glisser(LARGEUR_BOOSTER * 2)
      await finirAnimation()
      expect(nombreOuvertures(fauxFetch)).toBe(0)
    })

    it('fait avancer le compte à rebours', async () => {
      afficherOuverture({
        '/api/boosters': reponseStock(0, 23 * MINUTE + 41 * SECONDE),
      })
      const message = await screen.findByText(/^Prochain booster à/)

      act(() => {
        vi.advanceTimersByTime(2 * SECONDE)
      })

      expect(message).toHaveTextContent('dans 23:39')
    })

    it('le dit quand le stock n’a pas pu être chargé', async () => {
      afficherOuverture({
        '/api/boosters': () => json({ detail: 'Erreur' }, 500),
      })

      expect(
        await screen.findByText(
          'Boosters indisponibles pour l’instant, réessaie dans un instant.',
        ),
      ).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Ouvrir le booster' }),
      ).toBeDisabled()
    })

    it('409 : affiche l’erreur et recharge le stock', async () => {
      // Le compteur disait 1, mais le booster a été ouvert ailleurs (autre onglet) : le
      // serveur répond 409, et le stock rechargé vaut 0.
      let appelsStock = 0
      const fauxFetch = afficherOuverture({
        '/api/boosters': () => {
          appelsStock += 1
          return reponseStock(appelsStock === 1 ? 1 : 0)()
        },
        [URL_OUVERTURE]: () =>
          json({ detail: 'Plus aucun booster disponible' }, 409),
      })

      fireEvent.click(await boutonOuvrir())

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Plus aucun booster disponible',
      )
      expect(
        await screen.findByText('Plus de booster pour l’instant.'),
      ).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Ouvrir le booster' }),
      ).toBeDisabled()
      expect(screen.getByTestId('booster')).not.toHaveClass('booster-s-ouvre')
      expect(appelsStock).toBe(2)
      expect(nombreOuvertures(fauxFetch)).toBe(1)
    })

    it('autre erreur : message, et on peut réessayer', async () => {
      let appelsStock = 0
      afficherOuverture({
        '/api/boosters': () => {
          appelsStock += 1
          return reponseStock(24)()
        },
        [URL_OUVERTURE]: () => json({}, 500),
      })

      fireEvent.click(await boutonOuvrir())

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Le serveur a rencontré un problème, réessaie dans un instant.',
      )
      expect(
        screen.getByRole('button', { name: 'Ouvrir le booster' }),
      ).toBeEnabled()
      // Pas de 409 : inutile de recharger le stock.
      expect(appelsStock).toBe(1)
    })
  })

  describe('révélation', () => {
    it('révèle les cartes une par une, au clic sur la carte ou au bouton', async () => {
      afficherOuverture()
      await ouvrir()

      expect(within(carteAffichee()).getByText('Aurore')).toBeInTheDocument()
      // Une seule carte à la fois : la suivante n'est pas encore là.
      expect(screen.queryByText('Brume')).not.toBeInTheDocument()

      passer('Révéler la carte suivante')
      expect(screen.getByText('Carte 2 sur 5')).toBeInTheDocument()
      expect(within(carteAffichee()).getByText('Brume')).toBeInTheDocument()
      expect(screen.queryByText('Aurore')).not.toBeInTheDocument()

      passer('Carte suivante')
      expect(screen.getByText('Carte 3 sur 5')).toBeInTheDocument()
      expect(within(carteAffichee()).getByText('Comète')).toBeInTheDocument()

      passer('Carte suivante')
      passer('Carte suivante')
      expect(screen.getByText('Carte 5 sur 5')).toBeInTheDocument()
      expect(within(carteAffichee()).getByText('Éclipse')).toBeInTheDocument()

      // Dernière carte : les boutons changent.
      expect(
        screen.queryByRole('button', { name: 'Dernière carte' }),
      ).not.toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Voir le récapitulatif' }),
      ).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Passer au récapitulatif' }),
      ).toBeInTheDocument()
    })

    it('« Dernière carte » amène sur la 5e, encore face cachée', async () => {
      afficherOuverture({
        [URL_OUVERTURE]: reponseOuverture({
          cartes: [
            carte(1),
            carte(2),
            carte(3),
            carte(4),
            carte(5, { rarity: 'EPIC', variant: 'unique', nouvelle: true }),
          ],
        }),
      })
      await ouvrir()

      passer('Dernière carte')

      expect(screen.getByText('Carte 5 sur 5')).toBeInTheDocument()
      const zone = carteAffichee()
      expect(within(zone).getByTestId('dos-carte')).toBeInTheDocument()
      // Rien ne trahit la carte : ni image, ni nom, ni badge, ni effet.
      expect(within(zone).queryByRole('presentation')).not.toBeInTheDocument()
      expect(within(zone).queryByText('Éclipse')).not.toBeInTheDocument()
      expect(within(zone).queryByText('Nouvelle !')).not.toBeInTheDocument()
      expect(within(zone).queryByText('Unique')).not.toBeInTheDocument()
      expect(within(zone).getByTestId('dos-carte')).not.toHaveClass(
        'effet-unique',
      )
      // On ne peut ni sauter au récapitulatif ni repasser par « Dernière carte ».
      expect(
        screen.queryByRole('button', { name: 'Voir le récapitulatif' }),
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Dernière carte' }),
      ).not.toBeInTheDocument()
    })

    it.each([
      ['un clic sur la carte', 'Carte face cachée, la retourner'],
      ['le bouton', 'Retourner la carte'],
    ])('la carte face cachée se retourne avec %s', async (_moyen, nom) => {
      afficherOuverture()
      await ouvrir()
      passer('Dernière carte')

      fireEvent.click(screen.getByRole('button', { name: nom }))

      const zone = carteAffichee()
      expect(within(zone).queryByTestId('dos-carte')).not.toBeInTheDocument()
      expect(within(zone).getByText('Éclipse')).toBeInTheDocument()
      expect(within(zone).getByText('Nouvelle !')).toBeInTheDocument()
      // Toujours la 5e : retourner ne fait pas avancer.
      expect(screen.getByText('Carte 5 sur 5')).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Voir le récapitulatif' }),
      ).toBeInTheDocument()
    })

    it('« Dernière carte » depuis la 4e aussi', async () => {
      afficherOuverture()
      await ouvrir()
      for (let i = 0; i < 3; i++) {
        passer('Carte suivante')
      }
      expect(within(carteAffichee()).getByText('Dune')).toBeInTheDocument()

      passer('Dernière carte')

      expect(screen.getByText('Carte 5 sur 5')).toBeInTheDocument()
      expect(screen.getByTestId('dos-carte')).toBeInTheDocument()
    })

    it('la carte vue part vers la droite avant que la suivante arrive', async () => {
      afficherOuverture()
      await ouvrir()

      fireEvent.click(screen.getByRole('button', { name: 'Carte suivante' }))

      // Pendant la sortie : toujours la 1re carte, avec l'animation de sortie.
      expect(screen.getByText('Carte 1 sur 5')).toBeInTheDocument()
      expect(within(carteAffichee()).getByText('Aurore')).toBeInTheDocument()
      expect(
        screen.getByTestId('cadre-carte').closest('.carte-sortante'),
      ).not.toBeNull()

      act(() => {
        vi.advanceTimersByTime(DUREE_SORTIE - 1)
      })
      expect(screen.getByText('Carte 1 sur 5')).toBeInTheDocument()

      act(() => {
        vi.advanceTimersByTime(1)
      })
      // La 2e arrive, avec l'animation de retournement (plus celle de sortie).
      expect(screen.getByText('Carte 2 sur 5')).toBeInTheDocument()
      const cadre = screen.getByTestId('cadre-carte')
      expect(cadre.closest('.carte-revelee')).not.toBeNull()
      expect(cadre.closest('.carte-sortante')).toBeNull()
    })

    it('un double clic pendant la sortie n’avance que d’une carte', async () => {
      afficherOuverture()
      await ouvrir()

      fireEvent.click(screen.getByRole('button', { name: 'Carte suivante' }))
      fireEvent.click(
        screen.getByRole('button', { name: 'Révéler la carte suivante' }),
      )
      // « Dernière carte » pendant la sortie : ignoré aussi.
      fireEvent.click(screen.getByRole('button', { name: 'Dernière carte' }))
      act(() => {
        vi.advanceTimersByTime(DUREE_SORTIE * 3)
      })

      expect(screen.getByText('Carte 2 sur 5')).toBeInTheDocument()
    })

    it('retourner la carte face cachée se fait sur place, sans sortie', async () => {
      afficherOuverture()
      await ouvrir()
      passer('Dernière carte')

      fireEvent.click(
        screen.getByRole('button', { name: 'Retourner la carte' }),
      )

      // Tout de suite, sans attendre : la même carte, maintenant face visible.
      expect(within(carteAffichee()).getByText('Éclipse')).toBeInTheDocument()
      expect(
        screen.getByTestId('cadre-carte').closest('.carte-sortante'),
      ).toBeNull()
    })

    it('le badge « Nouvelle ! » est en haut à droite, à cheval sur le bord', async () => {
      afficherOuverture()
      await ouvrir()
      passer('Carte suivante')

      expect(within(carteAffichee()).getByText('Nouvelle !')).toHaveClass(
        '-top-2.5',
        '-right-2.5',
      )
    })

    it('pas de contour visible autour d’une carte normale', async () => {
      afficherOuverture()
      await ouvrir()

      const cadre = screen.getByTestId('cadre-carte')
      expect(cadre).toHaveClass('border-transparent')
      expect(cadre).not.toHaveClass('effet-golden', 'effet-unique')
    })

    it('affiche l’image, la rareté et le numéro de la carte', async () => {
      afficherOuverture()
      await ouvrir()
      retournerDerniereCarte()

      const zone = carteAffichee()
      // alt="" : l'image est décorative, d'où le rôle « presentation ».
      expect(within(zone).getByRole('presentation')).toHaveAttribute(
        'src',
        '/images/large/5.webp',
      )
      expect(zone).toHaveTextContent('Épique · n° 50')
    })

    it('badge « Nouvelle ! » seulement sur une carte pas encore possédée', async () => {
      afficherOuverture()
      await ouvrir()

      // Carte 1 : déjà possédée.
      expect(
        within(carteAffichee()).queryByText('Nouvelle !'),
      ).not.toBeInTheDocument()

      // Carte 2 : nouvelle.
      passer('Carte suivante')
      expect(
        within(carteAffichee()).getByText('Nouvelle !'),
      ).toBeInTheDocument()

      // Carte 3 : déjà possédée.
      passer('Carte suivante')
      expect(
        within(carteAffichee()).queryByText('Nouvelle !'),
      ).not.toBeInTheDocument()
    })

    it('booster golden : badge et cadre doré sur chaque carte', async () => {
      afficherOuverture({
        [URL_OUVERTURE]: reponseOuverture({ type: 'golden' }),
      })
      await ouvrir()

      expect(screen.getByText('Booster golden !')).toBeInTheDocument()
      expect(screen.getByTestId('cadre-carte')).toHaveClass('effet-golden')

      // Face cachée aussi : on sait déjà que le booster est golden.
      passer('Dernière carte')
      expect(screen.getByTestId('dos-carte')).toHaveClass('effet-golden')

      fireEvent.click(
        screen.getByRole('button', { name: 'Retourner la carte' }),
      )
      expect(screen.getByTestId('cadre-carte')).toHaveClass('effet-golden')
    })

    it('booster normal : ni badge ni cadre doré', async () => {
      afficherOuverture()
      await ouvrir()

      expect(screen.queryByText('Booster golden !')).not.toBeInTheDocument()
      expect(screen.getByTestId('cadre-carte')).not.toHaveClass('effet-golden')
    })

    it('carte unique : bordure qui scintille et mention « Unique »', async () => {
      afficherOuverture({
        [URL_OUVERTURE]: reponseOuverture({
          cartes: [
            carte(1),
            carte(2),
            carte(3),
            carte(4),
            carte(5, { rarity: 'EPIC', variant: 'unique' }),
          ],
        }),
      })
      await ouvrir()

      // Carte 1 : standard.
      expect(screen.getByTestId('cadre-carte')).not.toHaveClass('effet-unique')
      expect(
        within(carteAffichee()).queryByText('Unique'),
      ).not.toBeInTheDocument()

      retournerDerniereCarte()
      expect(screen.getByTestId('cadre-carte')).toHaveClass('effet-unique')
      expect(within(carteAffichee()).getByText('Unique')).toBeInTheDocument()
    })
  })

  describe('récapitulatif', () => {
    /** Ouvre un booster, retourne la dernière carte, puis passe au récapitulatif. */
    async function allerAuRecapitulatif() {
      await ouvrir()
      retournerDerniereCarte()
      fireEvent.click(
        screen.getByRole('button', { name: 'Voir le récapitulatif' }),
      )
      return screen.getByRole('region', { name: 'Récapitulatif du booster' })
    }

    it('montre les 5 cartes dans l’ordre, avec leurs badges', async () => {
      afficherOuverture({
        [URL_OUVERTURE]: reponseOuverture({
          cartes: [
            carte(1),
            carte(2, { nouvelle: true }),
            carte(3),
            carte(4),
            carte(5, { rarity: 'EPIC', variant: 'unique', nouvelle: true }),
          ],
        }),
      })

      const recap = await allerAuRecapitulatif()

      const cartes = within(recap).getAllByRole('listitem')
      expect(cartes).toHaveLength(5)
      cartes.forEach((element, i) => {
        expect(element).toHaveTextContent(NOMS[i])
      })
      expect(within(recap).getAllByText('Nouvelle !')).toHaveLength(2)
      expect(within(cartes[1]).getByText('Nouvelle !')).toBeInTheDocument()
      expect(within(cartes[4]).getByText('Nouvelle !')).toBeInTheDocument()
      expect(within(recap).getAllByText('Unique')).toHaveLength(1)
      expect(within(cartes[4]).getByTestId('cadre-carte')).toHaveClass(
        'effet-unique',
      )
      // Le focus clavier est posé sur le titre (le bouton cliqué a disparu).
      expect(within(recap).getByRole('heading')).toHaveFocus()
    })

    it('le titre compte les cartes de chaque rareté, de la plus courante à la plus rare', async () => {
      afficherOuverture({
        [URL_OUVERTURE]: reponseOuverture({
          // Dans le désordre : le titre, lui, suit l'ordre des raretés.
          cartes: [
            carte(1, { rarity: 'SPE' }),
            carte(2),
            carte(3, { rarity: 'SPE' }),
            carte(4, { rarity: 'EPIC' }),
            carte(5, { rarity: 'RARE' }),
          ],
        }),
      })

      const recap = await allerAuRecapitulatif()

      expect(within(recap).getByRole('heading')).toHaveTextContent(
        'Ton booster : 1 Classique · 2 Spé · 1 Rare · 1 Épique',
      )
    })

    it('le titre ne cite que les raretés obtenues, au pluriel si besoin', async () => {
      // Par défaut : 4 classiques et 1 épique.
      afficherOuverture()

      const recap = await allerAuRecapitulatif()

      expect(within(recap).getByRole('heading')).toHaveTextContent(
        /^Ton booster : 4 Classiques · 1 Épique$/,
      )
    })

    it('les cartes forment un arc : le milieu droit, les bords penchés', async () => {
      afficherOuverture()

      const recap = await allerAuRecapitulatif()

      const cartes = within(recap).getAllByRole('listitem')
      expect(cartes[0]).toHaveClass('sm:-rotate-12')
      expect(cartes[1]).toHaveClass('sm:-rotate-6')
      expect(cartes[2].className).not.toMatch(/rotate/)
      expect(cartes[3]).toHaveClass('sm:rotate-6')
      expect(cartes[4]).toHaveClass('sm:rotate-12')
    })

    it('sur téléphone : 3 cartes, puis 2 centrées sur la 2e ligne', async () => {
      afficherOuverture()

      const recap = await allerAuRecapitulatif()

      // Grille de 6 colonnes, 2 par carte : seule la 4e est décalée d'une colonne.
      const cartes = within(recap).getAllByRole('listitem')
      cartes.forEach((element, i) => {
        expect(element).toHaveClass('col-span-2')
        if (i === 3) {
          expect(element).toHaveClass('col-start-2')
        } else {
          expect(element).not.toHaveClass('col-start-2')
        }
      })
    })

    it('on y arrive aussi en cliquant sur la dernière carte', async () => {
      afficherOuverture()
      await ouvrir()
      retournerDerniereCarte()

      fireEvent.click(
        screen.getByRole('button', { name: 'Passer au récapitulatif' }),
      )

      expect(
        screen.getByRole('region', { name: 'Récapitulatif du booster' }),
      ).toBeInTheDocument()
    })

    it('booster golden : le badge et les cadres dorés restent', async () => {
      afficherOuverture({
        [URL_OUVERTURE]: reponseOuverture({ type: 'golden' }),
      })

      const recap = await allerAuRecapitulatif()

      expect(within(recap).getByText('Booster golden !')).toBeInTheDocument()
      const cadres = within(recap).getAllByTestId('cadre-carte')
      expect(cadres).toHaveLength(5)
      for (const cadre of cadres) {
        expect(cadre).toHaveClass('effet-golden')
      }
    })

    it('« Ouvrir un autre » réaffiche un booster fermé, sans rien dépenser', async () => {
      const fauxFetch = afficherOuverture()
      await allerAuRecapitulatif()

      fireEvent.click(
        screen.getByRole('button', {
          name: 'Ouvrir un autre booster (23 restants)',
        }),
      )

      expect(await boutonOuvrir()).toBeInTheDocument()
      expect(nombreOuvertures(fauxFetch)).toBe(1)
    })

    it.each([
      [
        23,
        'Ouvrir un autre23 restants',
        'Ouvrir un autre booster (23 restants)',
      ],
      [1, 'Ouvrir un autre1 restant', 'Ouvrir un autre booster (1 restant)'],
    ])(
      '« Ouvrir un autre » donne le stock restant (%i)',
      async (stock, texte, nom) => {
        afficherOuverture({ [URL_OUVERTURE]: reponseOuverture({ stock }) })

        await allerAuRecapitulatif()

        const bouton = screen.getByRole('button', { name: nom })
        // À l'écran : « Ouvrir un autre | 23 restants », le trait étant un élément vide.
        expect(bouton).toHaveTextContent(texte)
        expect(bouton).toBeEnabled()
        // Le nombre restant est écrit plus fin que le reste du bouton.
        expect(within(bouton).getByText(/restants?$/)).toHaveClass(
          'font-normal',
        )
      },
    )

    it('« Ouvrir un autre » est désactivé quand il n’en reste plus', async () => {
      afficherOuverture({ [URL_OUVERTURE]: reponseOuverture({ stock: 0 }) })

      await allerAuRecapitulatif()

      expect(
        screen.getByRole('button', {
          name: 'Ouvrir un autre booster (0 restant)',
        }),
      ).toBeDisabled()
    })

    it('« Retour à l’accueil » mène à l’accueil', async () => {
      afficherOuverture()
      await allerAuRecapitulatif()

      fireEvent.click(screen.getByRole('link', { name: 'Retour à l’accueil' }))

      expect(
        await screen.findByRole('heading', { name: 'Tes boosters' }),
      ).toBeInTheDocument()
    })
  })

  it('le bouton de l’accueil mène au booster fermé', async () => {
    const fauxFetch = simulerApi({
      '/api/moi': () => json(ALICE),
      '/api/boosters': reponseStock(24),
    })
    afficher('/')

    fireEvent.click(
      await screen.findByRole('link', { name: 'Ouvrir un booster' }),
    )

    expect(await boutonOuvrir()).toBeInTheDocument()
    expect(nombreOuvertures(fauxFetch)).toBe(0)
  })

  it('le booster de l’accueil mène aussi au booster fermé', async () => {
    const fauxFetch = simulerApi({
      '/api/moi': () => json(ALICE),
      '/api/boosters': reponseStock(24),
    })
    afficher('/')

    fireEvent.click(await screen.findByTestId('booster-accueil'))

    expect(await boutonOuvrir()).toBeInTheDocument()
    expect(nombreOuvertures(fauxFetch)).toBe(0)
  })

  it('sans booster, celui de l’accueil n’est pas un lien', async () => {
    simulerApi({
      '/api/moi': () => json(ALICE),
      '/api/boosters': reponseStock(0),
    })
    afficher('/')

    // Le stock est chargé quand le bouton (désactivé) remplace le chargement.
    expect(
      await screen.findByRole('button', { name: 'Ouvrir un booster' }),
    ).toBeDisabled()
    expect(screen.queryByTestId('booster-accueil')).not.toBeInTheDocument()
  })
})
