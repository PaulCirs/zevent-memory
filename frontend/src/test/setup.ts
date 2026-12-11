import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// Démonte les composants rendus entre deux tests.
afterEach(() => {
  cleanup()
})

// Fausse horloge et findBy… de Testing Library.
//
// Les findBy… (et waitFor) réessaient toutes les 50 ms jusqu'à ce que l'élément
// apparaisse. Avec une fausse horloge (vi.useFakeTimers), ces 50 ms ne passeraient
// jamais : le test resterait bloqué. Testing Library sait gérer ce cas, mais ne reconnaît
// que les fausses horloges de Jest : il regarde si une variable globale `jest` existe.
// On lui en fournit une, qui fait avancer celle de Vitest. Les findBy… avancent alors la
// fausse horloge eux-mêmes, par pas de 50 ms : le temps ne bouge que quand le test le
// décide, et chaque lancement donne exactement le même résultat, même sur une machine
// lente. (Sans fausse horloge active, Testing Library ignore cette variable.)
Object.assign(globalThis, {
  jest: {
    advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms),
  },
})
