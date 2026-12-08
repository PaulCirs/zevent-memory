import { describe, expect, it } from 'vitest'
import { formaterDuree, formaterIlYa } from './temps'

const SECONDE = 1000
const MINUTE = 60 * SECONDE
const HEURE = 60 * MINUTE
const JOUR = 24 * HEURE

describe('formaterDuree', () => {
  it.each([
    [0, '0:00'],
    [5 * SECONDE, '0:05'],
    [MINUTE + SECONDE, '1:01'],
    [23 * MINUTE + 41 * SECONDE, '23:41'],
    [59 * MINUTE + 59 * SECONDE, '59:59'],
    [HEURE, '1:00:00'],
    [HEURE + 5 * MINUTE + 9 * SECONDE, '1:05:09'],
  ])('%i ms → %s', (ms, attendu) => {
    expect(formaterDuree(ms)).toBe(attendu)
  })

  it('arrondit à la seconde supérieure', () => {
    // 4,2 s restantes : on affiche 0:05, pas 0:04 (sinon « 0:00 » s'afficherait une
    // seconde avant l'échéance).
    expect(formaterDuree(4200)).toBe('0:05')
    expect(formaterDuree(1)).toBe('0:01')
    // Juste sous une heure : l'arrondi fait passer à 1:00:00.
    expect(formaterDuree(HEURE - 1)).toBe('1:00:00')
  })

  it('affiche 0:00 une fois l’échéance passée', () => {
    expect(formaterDuree(-5 * SECONDE)).toBe('0:00')
  })
})

describe('formaterIlYa', () => {
  it.each([
    [0, 'à l’instant'],
    [59 * SECONDE, 'à l’instant'],
    [MINUTE, 'il y a 1 min'],
    [5 * MINUTE + 59 * SECONDE, 'il y a 5 min'],
    [59 * MINUTE + 59 * SECONDE, 'il y a 59 min'],
    [HEURE, 'il y a 1 h'],
    [23 * HEURE + 59 * MINUTE, 'il y a 23 h'],
    [JOUR, 'il y a 1 j'],
    [45 * JOUR, 'il y a 45 j'],
  ])('%i ms → %s', (ms, attendu) => {
    // Arrondi à l'unité inférieure : 5 min 59 s restent « 5 min ».
    expect(formaterIlYa(ms)).toBe(attendu)
  })

  it('dit « à l’instant » pour une date un peu dans le futur', () => {
    // Horloges légèrement décalées malgré le recalage : jamais « il y a -1 min ».
    expect(formaterIlYa(-30 * SECONDE)).toBe('à l’instant')
    expect(formaterIlYa(-2 * HEURE)).toBe('à l’instant')
  })
})
