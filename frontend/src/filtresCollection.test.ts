import { describe, expect, it } from 'vitest'
import type { CarteDeCollection, Rarete } from './api'
import {
  compter,
  ecrireFiltres,
  filtrerEtTrier,
  FILTRES_PAR_DEFAUT,
  formaterPourcentage,
  lireFiltres,
  normaliser,
  POSSESSIONS,
  pourcentage,
  TRIS,
  type Filtres,
} from './filtresCollection'

/** Une carte de collection ; par défaut une classique manquante. */
function carte(
  number: string,
  changements: Partial<CarteDeCollection> = {},
): CarteDeCollection {
  return {
    // Numéro en chiffres : même id. Sinon (« BO1 »), le test donne l'id lui-même.
    cardId: Number(number),
    number,
    name: `Carte ${number}`,
    rarity: 'COMMON',
    imageThumb: `thumb/${number}.webp`,
    exemplaires: 0,
    unique: false,
    premiereObtention: null,
    ...changements,
  }
}

const JOUR = 86_400_000
const ilYA = (jours: number) => new Date(Date.UTC(2026, 11, 10) - jours * JOUR)

const numeros = (cartes: CarteDeCollection[]) => cartes.map((c) => c.number)
const avec = (modif: Partial<Filtres>): Filtres => ({
  ...FILTRES_PAR_DEFAUT,
  ...modif,
})

// Un petit catalogue, dans l'ordre des numéros (celui de l'API).
const CATALOGUE: CarteDeCollection[] = [
  carte('1', {
    name: 'Épée de feu',
    exemplaires: 1,
    premiereObtention: ilYA(5),
  }),
  carte('2', { name: 'Bouclier', rarity: 'RARE' }),
  carte('3', {
    name: 'Dragon',
    rarity: 'EPIC',
    exemplaires: 3,
    unique: true,
    premiereObtention: ilYA(1),
  }),
  carte('4', {
    name: 'Potion',
    rarity: 'SPE',
    exemplaires: 2,
    premiereObtention: ilYA(10),
  }),
  carte('5', { name: 'Épouvantail', rarity: 'EPIC' }),
  carte('BO1', {
    cardId: 106,
    name: 'Bonus',
    rarity: 'RARE',
    exemplaires: 1,
    premiereObtention: ilYA(1),
  }),
]

// --- Filtres dans l'URL -----------------------------------------------------------------------

describe('lireFiltres', () => {
  it('sans paramètre : les valeurs par défaut', () => {
    expect(lireFiltres(new URLSearchParams())).toEqual(FILTRES_PAR_DEFAUT)
  })

  it('lit tous les paramètres', () => {
    const params = new URLSearchParams(
      'q=dra&rarete=EPIC&afficher=doublons&tri=obtention',
    )
    expect(lireFiltres(params)).toEqual({
      recherche: 'dra',
      rarete: 'EPIC',
      possession: 'doublons',
      tri: 'obtention',
    })
  })

  it('ignore les valeurs inconnues au lieu de planter', () => {
    const params = new URLSearchParams(
      'rarete=LEGENDAIRE&afficher=nimporte&tri=prix',
    )
    expect(lireFiltres(params)).toEqual(FILTRES_PAR_DEFAUT)
  })

  it('la rareté est sensible à la casse (valeurs de l’API)', () => {
    expect(lireFiltres(new URLSearchParams('rarete=epic')).rarete).toBeNull()
  })

  it.each(['COMMON', 'SPE', 'RARE', 'EPIC'] satisfies Rarete[])(
    'accepte la rareté %s',
    (rarete) => {
      expect(lireFiltres(new URLSearchParams({ rarete })).rarete).toBe(rarete)
    },
  )
})

describe('ecrireFiltres', () => {
  it('par défaut : adresse sans paramètre', () => {
    expect(ecrireFiltres(FILTRES_PAR_DEFAUT).toString()).toBe('')
  })

  it('n’écrit que ce qui diffère du défaut', () => {
    expect(ecrireFiltres(avec({ tri: 'rarete' })).toString()).toBe('tri=rarete')
  })

  it('encode la recherche (espaces, accents)', () => {
    const params = ecrireFiltres(avec({ recherche: 'épée de' }))
    expect(lireFiltres(params).recherche).toBe('épée de')
  })

  // Aller-retour : toute combinaison écrite puis relue redonne les mêmes filtres.
  const combinaisons: Filtres[] = []
  for (const rarete of [null, 'COMMON', 'SPE', 'RARE', 'EPIC'] as const) {
    for (const { valeur: possession } of POSSESSIONS) {
      for (const { valeur: tri } of TRIS) {
        combinaisons.push({ recherche: 'x y', rarete, possession, tri })
      }
    }
  }
  it(`aller-retour sur les ${String(combinaisons.length)} combinaisons`, () => {
    for (const filtres of combinaisons) {
      expect(lireFiltres(ecrireFiltres(filtres))).toEqual(filtres)
    }
  })
})

// --- Recherche --------------------------------------------------------------------------------

describe('normaliser', () => {
  it('retire casse et accents', () => {
    expect(normaliser('ÉPÉE Ça Où')).toBe('epee ca ou')
  })

  it('retire les espaces autour', () => {
    expect(normaliser('  dragon ')).toBe('dragon')
  })
})

describe('recherche', () => {
  const chercher = (recherche: string) =>
    numeros(filtrerEtTrier(CATALOGUE, avec({ recherche })))

  it('vide : toutes les cartes', () => {
    expect(chercher('')).toEqual(numeros(CATALOGUE))
  })

  it('ignore la casse', () => {
    expect(chercher('DRAGON')).toEqual(['3'])
  })

  it('ignore les accents, dans les deux sens', () => {
    expect(chercher('epee')).toEqual(['1'])
    expect(chercher('éPÉE')).toEqual(['1'])
  })

  it('trouve un morceau du nom', () => {
    expect(chercher('o')).toEqual(['3', '4', 'BO1'])
  })

  it('ne trouve pas une carte manquante par son nom', () => {
    // Bouclier (2) et Épouvantail (5) sont manquantes : leur nom est caché.
    expect(chercher('bouclier')).toEqual([])
    expect(chercher('épou')).toEqual([])
  })

  it('« ??? » ne trouve rien', () => {
    expect(chercher('???')).toEqual([])
  })

  it('seulement des espaces : comme une recherche vide', () => {
    expect(chercher('   ')).toEqual(numeros(CATALOGUE))
  })
})

// --- Filtres ----------------------------------------------------------------------------------

describe('filtres', () => {
  const filtrer = (modif: Partial<Filtres>) =>
    numeros(filtrerEtTrier(CATALOGUE, avec(modif)))

  it.each([
    ['COMMON', ['1']],
    ['SPE', ['4']],
    ['RARE', ['2', 'BO1']],
    ['EPIC', ['3', '5']],
  ] as const)('rareté %s', (rarete, attendu) => {
    expect(filtrer({ rarete })).toEqual(attendu)
  })

  it('possédées', () => {
    expect(filtrer({ possession: 'possedees' })).toEqual(['1', '3', '4', 'BO1'])
  })

  it('manquantes', () => {
    expect(filtrer({ possession: 'manquantes' })).toEqual(['2', '5'])
  })

  it('doublons : 2 exemplaires ou plus', () => {
    expect(filtrer({ possession: 'doublons' })).toEqual(['3', '4'])
  })

  it('possédées + manquantes = toutes, sans recouvrement', () => {
    const possedees = filtrer({ possession: 'possedees' })
    const manquantes = filtrer({ possession: 'manquantes' })
    expect([...possedees, ...manquantes].sort()).toEqual(
      numeros(CATALOGUE).sort(),
    )
  })

  it('les filtres se cumulent', () => {
    expect(filtrer({ rarete: 'EPIC', possession: 'possedees' })).toEqual(['3'])
    expect(filtrer({ rarete: 'RARE', possession: 'doublons' })).toEqual([])
    expect(
      filtrer({ rarete: 'EPIC', recherche: 'dra', possession: 'doublons' }),
    ).toEqual(['3'])
  })

  it('collection vide : rien de possédé, tout manquant', () => {
    const vide = CATALOGUE.map((c) => ({ ...c, exemplaires: 0, unique: false }))
    expect(filtrerEtTrier(vide, avec({ possession: 'possedees' }))).toEqual([])
    expect(
      filtrerEtTrier(vide, avec({ possession: 'manquantes' })),
    ).toHaveLength(CATALOGUE.length)
  })

  it('catalogue vide : liste vide', () => {
    expect(filtrerEtTrier([], FILTRES_PAR_DEFAUT)).toEqual([])
  })

  it('ne modifie pas la liste reçue', () => {
    const copie = [...CATALOGUE]
    filtrerEtTrier(CATALOGUE, avec({ tri: 'rarete' }))
    expect(CATALOGUE).toEqual(copie)
  })
})

// --- Tris -------------------------------------------------------------------------------------

describe('tris', () => {
  const trier = (tri: Filtres['tri']) =>
    numeros(filtrerEtTrier(CATALOGUE, avec({ tri })))

  it('numéro : l’ordre de l’API (BO1 reste à sa place)', () => {
    expect(trier('numero')).toEqual(['1', '2', '3', '4', '5', 'BO1'])
  })

  it('rareté : épiques, rares, spé, classiques ; à égalité, ordre des numéros', () => {
    expect(trier('rarete')).toEqual(['3', '5', '2', 'BO1', '4', '1'])
  })

  it('date d’obtention : dernières découvertes d’abord, manquantes à la fin', () => {
    // 3 et BO1 le même jour : ordre des numéros. Puis 1 (5 j), 4 (10 j), puis 2 et 5.
    expect(trier('obtention')).toEqual(['3', 'BO1', '1', '4', '2', '5'])
  })

  it('possédées d’abord ; à égalité, ordre des numéros', () => {
    expect(trier('possedees')).toEqual(['1', '3', '4', 'BO1', '2', '5'])
  })

  it('le tri s’applique après les filtres', () => {
    expect(
      numeros(
        filtrerEtTrier(CATALOGUE, avec({ rarete: 'RARE', tri: 'obtention' })),
      ),
    ).toEqual(['BO1', '2'])
  })
})

// --- Compteurs --------------------------------------------------------------------------------

describe('compter', () => {
  it('total et par rareté', () => {
    expect(compter(CATALOGUE)).toEqual({
      total: { possedees: 4, total: 6 },
      parRarete: {
        COMMON: { possedees: 1, total: 1 },
        SPE: { possedees: 1, total: 1 },
        RARE: { possedees: 1, total: 2 },
        EPIC: { possedees: 1, total: 2 },
      },
    })
  })

  it('un doublon compte pour une carte', () => {
    const { total } = compter([carte('1', { exemplaires: 7 })])
    expect(total).toEqual({ possedees: 1, total: 1 })
  })

  it('catalogue vide : tout à zéro', () => {
    const { total, parRarete } = compter([])
    expect(total).toEqual({ possedees: 0, total: 0 })
    expect(Object.values(parRarete)).toEqual(
      Array(4).fill({ possedees: 0, total: 0 }),
    )
  })

  it('la somme des raretés égale le total', () => {
    const { total, parRarete } = compter(CATALOGUE)
    const somme = Object.values(parRarete).reduce(
      (acc, c) => ({
        possedees: acc.possedees + c.possedees,
        total: acc.total + c.total,
      }),
      { possedees: 0, total: 0 },
    )
    expect(somme).toEqual(total)
  })
})

describe('pourcentage', () => {
  it.each([
    [0, 255, 0],
    [255, 255, 100],
    [1, 2, 50],
    // Arrondi au dixième INFÉRIEUR : 99,607… → 99,6 ; 66,666… → 66,6 (et pas 66,7).
    [254, 255, 99.6],
    [2, 3, 66.6],
    [1, 3, 33.3],
    [57, 100, 57],
    [29, 100, 29],
    [1, 1000, 0.1],
    [1, 1001, 0],
  ])('%i sur %i → %f', (possedees, total, attendu) => {
    expect(pourcentage({ possedees, total })).toBe(attendu)
  })

  it('catalogue vide : 0, pas NaN', () => {
    expect(pourcentage({ possedees: 0, total: 0 })).toBe(0)
  })

  it('jamais 100 tant qu’il manque une carte', () => {
    for (let total = 1; total <= 2000; total++) {
      expect(pourcentage({ possedees: total - 1, total })).toBeLessThan(100)
    }
  })

  it('jamais plus que la valeur exacte, jamais plus d’un dixième en dessous', () => {
    for (let total = 1; total <= 300; total++) {
      for (let possedees = 0; possedees <= total; possedees++) {
        const exact = (possedees / total) * 100
        const p = pourcentage({ possedees, total })
        expect(p).toBeLessThanOrEqual(exact + 1e-9)
        expect(exact - p).toBeLessThan(0.1 + 1e-9)
      }
    }
  })
})

describe('formaterPourcentage', () => {
  it.each([
    [71.4, '71,4\u202f%'],
    [100, '100\u202f%'],
    [0, '0\u202f%'],
    [50, '50\u202f%'],
    [0.1, '0,1\u202f%'],
  ])('%f → %s', (valeur, attendu) => {
    expect(formaterPourcentage(valeur)).toBe(attendu)
  })
})
