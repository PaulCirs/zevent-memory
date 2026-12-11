import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CarteDeCollection } from './api'
import { cleMemoireFiltres } from './filtresCollection'
import { afficher, ALICE, json, simulerApi } from './test/outils'
import VueCollection from './VueCollection'

/** Une carte telle que GET /api/collection l'envoie ; par défaut une classique manquante. */
function carteJson(number: string, changements: Record<string, unknown> = {}) {
  return {
    // Numéro en chiffres : même id. Sinon (« BO1 »), le test donne card_id lui-même.
    card_id: Number(number),
    number,
    name: `Carte ${number}`,
    rarity: 'COMMON',
    image_thumb: `thumb/${number}.webp`,
    exemplaires: 0,
    unique: false,
    premiere_obtention: null,
    ...changements,
  }
}

const CATALOGUE = [
  carteJson('1', {
    name: 'Épée de feu',
    exemplaires: 1,
    premiere_obtention: '2026-12-01T10:00:00Z',
  }),
  carteJson('2', { name: 'Bouclier', rarity: 'RARE' }),
  carteJson('3', {
    name: 'Dragon',
    rarity: 'EPIC',
    exemplaires: 3,
    unique: true,
    premiere_obtention: '2026-12-09T10:00:00Z',
  }),
  carteJson('BO1', { card_id: 106, name: 'Bonus', rarity: 'SPE' }),
]

function afficherCollection(cartes: unknown = CATALOGUE, url = '/collection') {
  const fauxFetch = simulerApi({
    '/api/moi': () => json(ALICE),
    '/api/collection': () => json(cartes),
  })
  afficher(url)
  return fauxFetch
}

/** La grille : la liste qui contient les cartes (la seule liste de liens vers un détail). */
const grille = async () => {
  await screen.findByRole('heading', { name: 'Ma collection' })
  const listes = await screen.findAllByRole('list')
  const trouvee = listes.find(
    (liste) => within(liste).queryAllByRole('link').length > 0,
  )
  if (trouvee === undefined) throw new Error('Grille introuvable')
  return trouvee
}

/** Les cartes affichées, dans l'ordre, par leur numéro (« #3 »). */
async function numerosAffiches() {
  const cartes = within(await grille()).getAllByRole('listitem')
  return cartes.map((li) => /#(\S+)/.exec(li.textContent)?.[1])
}

afterEach(() => {
  vi.unstubAllGlobals()
  // La mémoire des filtres ne doit pas passer d'un test à l'autre.
  sessionStorage.clear()
})

// --- Chargement et accès ----------------------------------------------------------------------

describe('page Collection', () => {
  it('appelle GET /api/collection et affiche le titre', async () => {
    const fauxFetch = afficherCollection()
    expect(
      await screen.findByRole('heading', { name: 'Ma collection' }),
    ).toBeInTheDocument()
    // Le titre s'affiche dès que la page est montée, AVANT que l'effet de chargement ne
    // lance la requête : on attend la grille, preuve que la réponse est arrivée.
    await grille()
    expect(fauxFetch).toHaveBeenCalledWith('/api/collection', expect.anything())
  })

  it('affiche « Chargement… » avant la réponse', async () => {
    const reponseQuiNArrivePas = new Promise<Response>(() => {})
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        url === '/api/collection'
          ? reponseQuiNArrivePas
          : url === '/api/moi'
            ? Promise.resolve(json(ALICE))
            : Promise.resolve(json({ stock: 1, prochaine_recharge: null })),
      ),
    )
    afficher('/collection')
    // Le titre de la page est là (le joueur est connu) : c'est bien la collection qui charge.
    await screen.findByRole('heading', { name: 'Ma collection' })
    expect(screen.getByText('Chargement…')).toBeInTheDocument()
  })

  it('affiche l’erreur de l’API', async () => {
    simulerApi({
      '/api/moi': () => json(ALICE),
      '/api/collection': () => json({ detail: 'Oups' }, 500),
    })
    afficher('/collection')
    // Le message de l'API (detail) est affiché tel quel.
    expect(await screen.findByRole('alert')).toHaveTextContent('Oups')
  })

  it('déconnecté : renvoie vers la connexion', async () => {
    simulerApi({ '/api/moi': () => json({ detail: 'Non connecté' }, 401) })
    afficher('/collection')
    expect(
      await screen.findByRole('button', { name: 'Se connecter' }),
    ).toBeInTheDocument()
  })

  it('onglet « Collection » dans la barre, marqué comme page en cours', async () => {
    afficherCollection()
    const onglet = await screen.findByRole('link', { name: 'Collection' })
    expect(onglet).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Accueil' })).not.toHaveAttribute(
      'aria-current',
    )
  })

  it('l’onglet « Collection » de l’accueil mène à la page', async () => {
    afficherCollection(CATALOGUE, '/')
    fireEvent.click(await screen.findByRole('link', { name: 'Collection' }))
    expect(
      await screen.findByRole('heading', { name: 'Ma collection' }),
    ).toBeInTheDocument()
  })
})

// --- Compteurs --------------------------------------------------------------------------------

describe('compteurs', () => {
  /** Le compteur global, texte lu par un lecteur d'écran (sr-only compris). Note :
   * toHaveTextContent remplace toute suite d'espaces (dont l'espace fine avant %) par une
   * espace simple. */
  async function compteurGlobal() {
    const texte = await screen.findByText('cartes possédées', { exact: false })
    return texte.closest('p')
  }

  /** Le pourcentage de complétion (le <p> entier, pas seulement son texte sr-only). */
  function completion() {
    return screen.getByText('de complétion', { exact: false }).closest('p')
  }

  it('global : possédées/total', async () => {
    afficherCollection()
    // 2 possédées (1 et 3) sur 4.
    expect(await compteurGlobal()).toHaveTextContent('2/4 cartes possédées')
  })

  it('pourcentage de complétion', async () => {
    afficherCollection()
    await compteurGlobal()
    expect(completion()).toHaveTextContent('50 % de complétion')
  })

  /** La partie remplie de la barre, sous le pourcentage. */
  function remplissage() {
    return completion()?.nextElementSibling?.firstElementChild as HTMLElement
  }

  it.each([
    // [exemplaires de chaque carte, partie coupée à droite]
    [[1, 0, 1, 0], '50%'],
    [[0, 0, 0, 0], '100%'],
    [[1, 1, 1, 1], '0%'],
  ])(
    'barre : le dégradé couvre tout le rail, coupé à droite (%j → %s)',
    async (exemplaires, coupe) => {
      afficherCollection(
        CATALOGUE.map((c, i) => ({ ...c, exemplaires: exemplaires[i] })),
      )
      await compteurGlobal()
      expect(remplissage().style.clipPath).toBe(
        `inset(0px ${coupe} 0px 0px round 9999px)`,
      )
    },
  )

  it('par rareté, des plus courantes aux plus rares, nom pour les lecteurs d’écran', async () => {
    afficherCollection()
    await grille()
    const raretes = within(
      screen.getByRole('list', { name: 'Par rareté' }),
    ).getAllByRole('listitem')
    expect(raretes.map((li) => li.textContent)).toEqual([
      'Classiques 1/1',
      'Spé 0/1',
      'Rares 0/1',
      'Épiques 1/1',
    ])
    // Le nom apparaît aussi au survol.
    expect(raretes.map((li) => li.title)).toEqual([
      'Classiques',
      'Spé',
      'Rares',
      'Épiques',
    ])
  })

  it('collection vide : 0/total et 0 %', async () => {
    afficherCollection(CATALOGUE.map((c) => ({ ...c, exemplaires: 0 })))
    expect(await compteurGlobal()).toHaveTextContent('0/4 cartes possédées')
    expect(completion()).toHaveTextContent('0 % de complétion')
  })

  it('les compteurs ne bougent pas avec les filtres', async () => {
    afficherCollection()
    await grille()
    fireEvent.click(screen.getByRole('button', { name: 'Rares' }))
    expect(await compteurGlobal()).toHaveTextContent('2/4')
    expect(completion()).toHaveTextContent('50 %')
  })
})

// --- Grille -----------------------------------------------------------------------------------

describe('grille', () => {
  it('toutes les cartes, dans l’ordre de l’API', async () => {
    afficherCollection()
    expect(await numerosAffiches()).toEqual(['1', '2', '3', 'BO1'])
    expect(screen.getByText('4 cartes')).toBeInTheDocument()
  })

  it('carte possédée : son nom, en couleur', async () => {
    afficherCollection()
    const lien = within(await grille()).getByRole('link', { name: /Dragon/ })
    expect(lien.querySelector('img')).not.toHaveClass('grayscale')
  })

  it('carte manquante : « ??? », image grisée, nom absent de la page', async () => {
    afficherCollection()
    const lien = within(await grille()).getByRole('link', { name: /#2/ })
    expect(lien).toHaveTextContent('???')
    expect(lien.querySelector('img')).toHaveClass('grayscale')
    expect(screen.queryByText('Bouclier')).not.toBeInTheDocument()
  })

  it('nombre d’exemplaires seulement à partir de 2', async () => {
    afficherCollection()
    const g = await grille()
    expect(within(g).getByRole('link', { name: /Dragon/ })).toHaveTextContent(
      '×3',
    )
    expect(
      within(g).getByRole('link', { name: /Épée de feu/ }),
    ).not.toHaveTextContent('×')
  })

  it('badge « Unique » seulement sur l’unique', async () => {
    afficherCollection()
    const g = await grille()
    expect(within(g).getAllByText('Unique')).toHaveLength(1)
    expect(within(g).getByRole('link', { name: /Dragon/ })).toHaveTextContent(
      'Unique',
    )
  })

  it('toutes les cartes mènent à leur détail, possédées ou non', async () => {
    afficherCollection()
    const liens = within(await grille()).getAllByRole('link')
    expect(liens.map((l) => l.getAttribute('href'))).toEqual([
      '/collection/1',
      '/collection/2',
      '/collection/3',
      '/collection/BO1',
    ])
  })

  it('miniatures chargées en différé depuis /images/', async () => {
    afficherCollection()
    const image = within(await grille())
      .getByRole('link', { name: /Dragon/ })
      .querySelector('img')
    expect(image).toHaveAttribute('src', '/images/thumb/3.webp')
    expect(image).toHaveAttribute('loading', 'lazy')
  })

  it('catalogue vide : message et bouton pour tout afficher', async () => {
    afficherCollection([])
    expect(
      await screen.findByText('Aucune carte ne correspond à ces filtres.'),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Tout afficher' }),
    ).toBeInTheDocument()
  })
})

// --- Filtres, tri, recherche ------------------------------------------------------------------

describe('filtres', () => {
  it('rareté : « Toutes », puis des plus courantes aux plus rares', async () => {
    afficherCollection()
    await grille()
    const groupe = screen.getByRole('group', { name: 'Rareté' })
    expect(
      within(groupe)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Toutes', 'Classiques', 'Spé', 'Rares', 'Épiques'])
  })

  it('afficher : les doublons entre possédées et manquantes', async () => {
    afficherCollection()
    await grille()
    const options = within(screen.getByLabelText('Afficher')).getAllByRole(
      'option',
    )
    expect(options.map((o) => o.textContent)).toEqual([
      'Toutes les cartes',
      'Possédées',
      'Doublons',
      'Manquantes',
    ])
  })

  it('rareté : bouton enfoncé et cartes filtrées', async () => {
    afficherCollection()
    await grille()
    const bouton = screen.getByRole('button', { name: 'Épiques' })
    fireEvent.click(bouton)
    expect(bouton).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Toutes' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(await numerosAffiches()).toEqual(['3'])
    expect(screen.getByText('1 carte')).toBeInTheDocument()
  })

  it('« Toutes » retire le filtre de rareté', async () => {
    afficherCollection(CATALOGUE, '/collection?rarete=EPIC')
    expect(await numerosAffiches()).toEqual(['3'])
    fireEvent.click(screen.getByRole('button', { name: 'Toutes' }))
    expect(await numerosAffiches()).toEqual(['1', '2', '3', 'BO1'])
  })

  it.each([
    ['possedees', ['1', '3']],
    ['manquantes', ['2', 'BO1']],
    ['doublons', ['3']],
  ])('afficher : %s', async (valeur, attendu) => {
    afficherCollection()
    await grille()
    fireEvent.change(screen.getByLabelText('Afficher'), {
      target: { value: valeur },
    })
    expect(await numerosAffiches()).toEqual(attendu)
  })

  it.each([
    ['numero', ['1', '2', '3', 'BO1']],
    ['rarete', ['3', '2', 'BO1', '1']],
    ['obtention', ['3', '1', '2', 'BO1']],
    ['possedees', ['1', '3', '2', 'BO1']],
  ])('tri : %s', async (valeur, attendu) => {
    afficherCollection()
    await grille()
    fireEvent.change(screen.getByLabelText('Trier par'), {
      target: { value: valeur },
    })
    expect(await numerosAffiches()).toEqual(attendu)
  })

  it('recherche : casse et accents ignorés', async () => {
    afficherCollection()
    await grille()
    fireEvent.change(screen.getByLabelText('Rechercher'), {
      target: { value: 'EPEE' },
    })
    expect(await numerosAffiches()).toEqual(['1'])
  })

  it('recherche : une carte manquante ne se trouve pas par son nom', async () => {
    afficherCollection()
    await grille()
    fireEvent.change(screen.getByLabelText('Rechercher'), {
      target: { value: 'bouclier' },
    })
    expect(
      await screen.findByText('Aucune carte ne correspond à ces filtres.'),
    ).toBeInTheDocument()
    expect(screen.getByText('0 carte')).toBeInTheDocument()
  })

  it('« Tout afficher » remet tous les filtres à zéro', async () => {
    afficherCollection(
      CATALOGUE,
      '/collection?q=zzz&rarete=RARE&afficher=doublons&tri=rarete',
    )
    fireEvent.click(
      await screen.findByRole('button', { name: 'Tout afficher' }),
    )
    expect(await numerosAffiches()).toEqual(['1', '2', '3', 'BO1'])
    expect(screen.getByLabelText('Rechercher')).toHaveValue('')
    expect(screen.getByLabelText('Afficher')).toHaveValue('toutes')
    expect(screen.getByLabelText('Trier par')).toHaveValue('numero')
  })

  it('les filtres de l’adresse sont appliqués à l’arrivée', async () => {
    afficherCollection(
      CATALOGUE,
      '/collection?afficher=possedees&tri=obtention&q=e',
    )
    // Possédées : 1 (Épée de feu) et 3 (Dragon) ; seule Épée de feu contient « e ».
    expect(await numerosAffiches()).toEqual(['1'])
    expect(screen.getByLabelText('Rechercher')).toHaveValue('e')
    expect(screen.getByLabelText('Afficher')).toHaveValue('possedees')
    expect(screen.getByLabelText('Trier par')).toHaveValue('obtention')
  })
})

// --- Mémoire des filtres ---------------------------------------------------------------------

describe('mémoire des filtres', () => {
  /** Part vers l'accueil puis revient par l'onglet Collection (adresse sans filtre). */
  async function allerRetour() {
    fireEvent.click(screen.getByRole('link', { name: 'Accueil' }))
    fireEvent.click(await screen.findByRole('link', { name: 'Collection' }))
    return grille()
  }

  it('retrouvés en revenant par l’onglet, recherche comprise', async () => {
    afficherCollection()
    await grille()
    fireEvent.click(screen.getByRole('button', { name: 'Épiques' }))
    fireEvent.change(screen.getByLabelText('Trier par'), {
      target: { value: 'obtention' },
    })
    fireEvent.change(screen.getByLabelText('Rechercher'), {
      target: { value: 'dra' },
    })

    await allerRetour()
    expect(screen.getByRole('button', { name: 'Épiques' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByLabelText('Trier par')).toHaveValue('obtention')
    expect(screen.getByLabelText('Rechercher')).toHaveValue('dra')
    expect(await numerosAffiches()).toEqual(['3'])
  })

  it('filtres retirés : rien n’est remis en revenant', async () => {
    afficherCollection()
    await grille()
    fireEvent.click(screen.getByRole('button', { name: 'Rares' }))
    fireEvent.click(screen.getByRole('button', { name: 'Toutes' }))

    await allerRetour()
    expect(screen.getByRole('button', { name: 'Toutes' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(await numerosAffiches()).toEqual(['1', '2', '3', 'BO1'])
  })

  it('mémorisés aussi quand ils viennent de l’adresse', async () => {
    afficherCollection(CATALOGUE, '/collection?rarete=EPIC')
    await grille()
    await allerRetour()
    expect(await numerosAffiches()).toEqual(['3'])
  })

  it('une adresse avec filtres passe avant la mémoire', async () => {
    sessionStorage.setItem(cleMemoireFiltres('Alice'), 'rarete=EPIC')
    afficherCollection(CATALOGUE, '/collection?rarete=RARE')
    expect(await numerosAffiches()).toEqual(['2'])
  })

  it('arrivée sur /collection : les filtres mémorisés sont repris', async () => {
    sessionStorage.setItem(cleMemoireFiltres('Alice'), 'rarete=EPIC&q=dra')
    afficherCollection()
    await grille()
    expect(screen.getByRole('button', { name: 'Épiques' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByLabelText('Rechercher')).toHaveValue('dra')
    expect(await numerosAffiches()).toEqual(['3'])
  })

  it('filtres repris puis retirés sur place : ils ne reviennent pas', async () => {
    sessionStorage.setItem(cleMemoireFiltres('Alice'), 'rarete=EPIC')
    afficherCollection()
    expect(await numerosAffiches()).toEqual(['3'])
    fireEvent.click(screen.getByRole('button', { name: 'Toutes' }))
    expect(await numerosAffiches()).toEqual(['1', '2', '3', 'BO1'])
    // Encore vrai un peu plus tard (pas de retour en arrière décalé).
    await new Promise((fin) => setTimeout(fin, 50))
    expect(await numerosAffiches()).toEqual(['1', '2', '3', 'BO1'])
  })

  it('propre à chaque joueur', async () => {
    sessionStorage.setItem(cleMemoireFiltres('Bob'), 'rarete=EPIC')
    afficherCollection()
    expect(await numerosAffiches()).toEqual(['1', '2', '3', 'BO1'])
  })

  it('mémoire invalide : ignorée, filtres par défaut', async () => {
    sessionStorage.setItem(
      cleMemoireFiltres('Alice'),
      'rarete=LEGENDAIRE&tri=nimporte',
    )
    afficherCollection()
    expect(await numerosAffiches()).toEqual(['1', '2', '3', 'BO1'])
    expect(screen.getByLabelText('Trier par')).toHaveValue('numero')
  })

  it('stockage refusé par le navigateur : la page marche quand même', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('refusé')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('refusé')
    })
    afficherCollection()
    await grille()
    fireEvent.click(screen.getByRole('button', { name: 'Rares' }))
    expect(await numerosAffiches()).toEqual(['2'])
    vi.restoreAllMocks()
  })
})

// --- Composant réutilisable (Profil de l'étape 8) --------------------------------------------

/** Affiche l'adresse en cours, pour vérifier ce que les filtres y écrivent. */
function Adresse() {
  const { pathname, search } = useLocation()
  return <output aria-label="adresse">{pathname + search}</output>
}

function afficherVue(cartes: CarteDeCollection[], lien?: boolean) {
  render(
    <MemoryRouter initialEntries={['/vue']}>
      <Routes>
        <Route
          path="/vue"
          element={
            <>
              <VueCollection
                cartes={cartes}
                lienCarte={lien ? (c) => `/x/${c.number}` : undefined}
              />
              <Adresse />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  )
}

const CARTES: CarteDeCollection[] = [
  {
    cardId: 1,
    number: '1',
    name: 'Épée de feu',
    rarity: 'COMMON',
    imageThumb: 'thumb/1.webp',
    exemplaires: 2,
    unique: false,
    premiereObtention: new Date('2026-12-01T10:00:00Z'),
  },
]

describe('VueCollection', () => {
  it('sans lienCarte : cartes non cliquables (lecture seule)', () => {
    afficherVue(CARTES)
    expect(screen.getByText('Épée de feu')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('avec lienCarte : chaque carte est un lien', () => {
    afficherVue(CARTES, true)
    expect(screen.getByRole('link', { name: /Épée de feu/ })).toHaveAttribute(
      'href',
      '/x/1',
    )
  })

  it('les filtres sont écrits dans l’adresse', () => {
    afficherVue(CARTES)
    fireEvent.click(screen.getByRole('button', { name: 'Épiques' }))
    fireEvent.change(screen.getByLabelText('Trier par'), {
      target: { value: 'obtention' },
    })
    expect(screen.getByLabelText('adresse')).toHaveTextContent(
      '/vue?rarete=EPIC&tri=obtention',
    )
  })

  it('sans clé de mémoire (Profil) : rien n’est mémorisé', () => {
    afficherVue(CARTES)
    fireEvent.click(screen.getByRole('button', { name: 'Épiques' }))
    expect(sessionStorage.length).toBe(0)
  })

  it('sans filtre, l’adresse reste sans paramètre', () => {
    afficherVue(CARTES)
    fireEvent.click(screen.getByRole('button', { name: 'Épiques' }))
    fireEvent.click(screen.getByRole('button', { name: 'Toutes' }))
    expect(screen.getByLabelText('adresse')).toHaveTextContent(/^\/vue$/)
  })
})
