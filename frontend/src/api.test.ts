import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  urlImage,
  versGrossesCartes,
  versStock,
  type GrosseCarteJson,
} from './api'

// Une heure fixe, à la seconde ronde : l'en-tête HTTP Date n'a pas de millisecondes.
const T0 = new Date('2026-12-05T12:00:00Z')
const MINUTE = 60_000

describe('versStock', () => {
  beforeEach(() => {
    // Fige Date.now() : le navigateur « croit » qu'il est T0.
    vi.useFakeTimers({ now: T0 })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const dansDixMinutes = (depuis: Date) =>
    new Date(depuis.getTime() + 10 * MINUTE).toISOString()

  it('garde l’heure telle quelle quand les deux horloges sont d’accord', () => {
    const stock = versStock(
      { stock: 12, prochaine_recharge: dansDixMinutes(T0) },
      T0.toUTCString(),
    )
    expect(stock).toEqual({
      stock: 12,
      prochaineRecharge: new Date(T0.getTime() + 10 * MINUTE),
    })
  })

  it('recale l’heure quand le serveur avance sur le navigateur', () => {
    // Le serveur est à T0 + 5 min quand le navigateur est à T0. Son « dans 10 minutes »
    // doit rester « dans 10 minutes » pour le navigateur.
    const serveur = new Date(T0.getTime() + 5 * MINUTE)
    const stock = versStock(
      { stock: 12, prochaine_recharge: dansDixMinutes(serveur) },
      serveur.toUTCString(),
    )
    expect(stock.prochaineRecharge).toEqual(
      new Date(T0.getTime() + 10 * MINUTE),
    )
  })

  it('recale aussi quand le serveur retarde', () => {
    const serveur = new Date(T0.getTime() - 3 * MINUTE)
    const stock = versStock(
      { stock: 12, prochaine_recharge: dansDixMinutes(serveur) },
      serveur.toUTCString(),
    )
    expect(stock.prochaineRecharge).toEqual(
      new Date(T0.getTime() + 10 * MINUTE),
    )
  })

  it.each([null, 'pas une date'])(
    'ne recale rien quand l’en-tête Date est %s',
    (enTete) => {
      const stock = versStock(
        { stock: 12, prochaine_recharge: dansDixMinutes(T0) },
        enTete,
      )
      expect(stock.prochaineRecharge).toEqual(
        new Date(T0.getTime() + 10 * MINUTE),
      )
    },
  )

  it('garde null quand le stock est plein', () => {
    expect(
      versStock({ stock: 48, prochaine_recharge: null }, T0.toUTCString()),
    ).toEqual({ stock: 48, prochaineRecharge: null })
  })
})

describe('versGrossesCartes', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: T0 })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** Une épique unique tirée par Alice à l'heure `quand` (heure du serveur). */
  const epique = (quand: Date): GrosseCarteJson => ({
    card_id: 42,
    number: '42',
    name: 'Carte 42',
    rarity: 'EPIC',
    variant: 'unique',
    image_thumb: 'thumb/42.webp',
    username: 'Alice',
    obtained_at: quand.toISOString(),
  })

  it('passe les noms en camelCase et la date en Date', () => {
    const ilYATroisMinutes = new Date(T0.getTime() - 3 * MINUTE)

    const cartes = versGrossesCartes(
      [epique(ilYATroisMinutes)],
      T0.toUTCString(),
    )

    expect(cartes).toEqual([
      {
        cardId: 42,
        number: '42',
        name: 'Carte 42',
        rarity: 'EPIC',
        variant: 'unique',
        imageThumb: 'thumb/42.webp',
        username: 'Alice',
        obtenueLe: ilYATroisMinutes,
      },
    ])
  })

  it('recale les heures quand le serveur avance sur le navigateur', () => {
    // Le serveur avance de 5 min : un tirage qu'il date de « il y a 3 min » doit rester
    // « il y a 3 min » pour le navigateur (et pas « dans 2 min »).
    const serveur = new Date(T0.getTime() + 5 * MINUTE)
    const quand = new Date(serveur.getTime() - 3 * MINUTE)

    const [carte] = versGrossesCartes([epique(quand)], serveur.toUTCString())

    expect(carte.obtenueLe).toEqual(new Date(T0.getTime() - 3 * MINUTE))
  })

  it('laisse les heures telles quelles sans en-tête Date', () => {
    const quand = new Date(T0.getTime() - 3 * MINUTE)

    const [carte] = versGrossesCartes([epique(quand)], null)

    expect(carte.obtenueLe).toEqual(quand)
  })

  it('garde l’ordre de l’API et accepte une liste vide', () => {
    const a = { ...epique(T0), card_id: 1 }
    const b = { ...epique(T0), card_id: 2 }
    expect(
      versGrossesCartes([b, a], T0.toUTCString()).map((c) => c.cardId),
    ).toEqual([2, 1])
    expect(versGrossesCartes([], T0.toUTCString())).toEqual([])
  })
})

describe('urlImage', () => {
  it('sert le chemin de la base sous /images/', () => {
    expect(urlImage('thumb/12-abc.webp')).toBe('/images/thumb/12-abc.webp')
  })
})
