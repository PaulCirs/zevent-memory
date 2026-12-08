import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { versStock } from './api'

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
