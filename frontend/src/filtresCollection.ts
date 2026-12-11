// Logique de la page Collection, sans affichage : filtres (lus et écrits dans l'URL), tri,
// recherche et compteurs. Tout se fait dans le navigateur, sur la liste complète reçue de
// GET /api/collection : changer un filtre ne refait pas de requête.

import type { CarteDeCollection, Rarete } from './api'
import { ORDRE_RARETES } from './raretes'

/** Quelles cartes afficher, selon ce que le joueur en possède. */
export type Possession = 'toutes' | 'possedees' | 'manquantes' | 'doublons'

export type Tri = 'numero' | 'rarete' | 'obtention' | 'possedees'

export type Filtres = {
  recherche: string
  /** null = toutes les raretés. */
  rarete: Rarete | null
  possession: Possession
  tri: Tri
}

export const FILTRES_PAR_DEFAUT: Filtres = {
  recherche: '',
  rarete: null,
  possession: 'toutes',
  tri: 'numero',
}

export const POSSESSIONS: { valeur: Possession; nom: string }[] = [
  { valeur: 'toutes', nom: 'Toutes les cartes' },
  { valeur: 'possedees', nom: 'Possédées' },
  { valeur: 'doublons', nom: 'Doublons' },
  { valeur: 'manquantes', nom: 'Manquantes' },
]

export const TRIS: { valeur: Tri; nom: string }[] = [
  { valeur: 'numero', nom: 'Numéro' },
  { valeur: 'rarete', nom: 'Rareté' },
  { valeur: 'obtention', nom: 'Date d’obtention' },
  { valeur: 'possedees', nom: 'Possédées d’abord' },
]

// --- Filtres dans l'URL -----------------------------------------------------------------------
// Les filtres vivent dans l'adresse (/collection?rarete=EPIC&tri=obtention), pas dans un
// état React : en revenant du détail d'une carte (bouton Retour), le joueur retrouve ses
// filtres, et un lien copié les garde.

// Noms des paramètres dans l'URL.
const PARAM = {
  recherche: 'q',
  rarete: 'rarete',
  possession: 'afficher',
  tri: 'tri',
} as const

/** Lit les filtres de l'URL. Une valeur inconnue (adresse tapée à la main, ancien lien)
 * est ignorée : on prend la valeur par défaut au lieu de planter. */
export function lireFiltres(params: URLSearchParams): Filtres {
  const rarete = params.get(PARAM.rarete)
  const possession = params.get(PARAM.possession)
  const tri = params.get(PARAM.tri)
  return {
    recherche: params.get(PARAM.recherche) ?? '',
    rarete: ORDRE_RARETES.find((r) => r === rarete) ?? null,
    possession:
      POSSESSIONS.find((p) => p.valeur === possession)?.valeur ??
      FILTRES_PAR_DEFAUT.possession,
    tri: TRIS.find((t) => t.valeur === tri)?.valeur ?? FILTRES_PAR_DEFAUT.tri,
  }
}

/** L'inverse de lireFiltres. Les valeurs par défaut ne sont pas écrites : sans filtre,
 * l'adresse reste /collection tout court. */
export function ecrireFiltres(filtres: Filtres): URLSearchParams {
  const params = new URLSearchParams()
  if (filtres.recherche !== '') params.set(PARAM.recherche, filtres.recherche)
  if (filtres.rarete !== null) params.set(PARAM.rarete, filtres.rarete)
  if (filtres.possession !== FILTRES_PAR_DEFAUT.possession) {
    params.set(PARAM.possession, filtres.possession)
  }
  if (filtres.tri !== FILTRES_PAR_DEFAUT.tri) params.set(PARAM.tri, filtres.tri)
  return params
}

// --- Mémoire des filtres ----------------------------------------------------------------------
//
// Les filtres de « Ma collection » sont aussi gardés dans le sessionStorage : un stockage du
// navigateur propre à l'ONGLET, vidé à sa fermeture. Le joueur qui part vers l'accueil puis
// revient (l'onglet mène à /collection, sans filtre) retrouve ses filtres.

/** Clé de la mémoire, propre au joueur : deux comptes ouverts tour à tour dans le même
 * onglet ne se mélangent pas leurs filtres. */
export function cleMemoireFiltres(pseudo: string): string {
  return `filtres-collection:${pseudo}`
}

// try/catch : le stockage peut être refusé (réglages de confidentialité, stockage plein).
// La mémoire n'est qu'un confort : sans elle, la page marche quand même.

/** Les filtres mémorisés, tels qu'écrits dans l'adresse (« rarete=RARE&q=… »), ou null. */
export function lireMemoire(cle: string): string | null {
  try {
    return sessionStorage.getItem(cle)
  } catch {
    return null
  }
}

export function ecrireMemoire(cle: string, filtres: string): void {
  try {
    sessionStorage.setItem(cle, filtres)
  } catch {
    // Rien : voir plus haut.
  }
}

// --- Filtrage et tri --------------------------------------------------------------------------

/** Pour comparer des noms sans tenir compte de la casse ni des accents : « Épée » → « epee ».
 *
 * normalize('NFD') sépare chaque lettre accentuée en lettre + accent (« é » → « e » + « ́ »),
 * puis \p{M} (les « marques » Unicode, dont les accents) les retire.
 */
export function normaliser(texte: string): string {
  return texte.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
}

function garderSelonPossession(
  carte: CarteDeCollection,
  possession: Possession,
): boolean {
  switch (possession) {
    case 'toutes':
      return true
    case 'possedees':
      return carte.exemplaires > 0
    case 'manquantes':
      return carte.exemplaires === 0
    case 'doublons':
      return carte.exemplaires > 1
  }
}

/** Compare deux cartes pour un tri. Négatif : `a` avant `b`. 0 : égalité, l'ordre de la
 * liste reçue (celui des numéros) est gardé, car sort() est STABLE (garanti depuis ES2019). */
function comparer(tri: Tri, a: CarteDeCollection, b: CarteDeCollection) {
  switch (tri) {
    case 'numero':
      return 0
    case 'rarete':
      // Les plus rares d'abord : épiques, rares, spé, classiques.
      return ORDRE_RARETES.indexOf(b.rarity) - ORDRE_RARETES.indexOf(a.rarity)
    case 'obtention':
      // Les dernières découvertes d'abord ; les manquantes (pas de date) à la fin.
      return (
        (b.premiereObtention?.getTime() ?? -Infinity) -
          (a.premiereObtention?.getTime() ?? -Infinity) ||
        // -Infinity - -Infinity donne NaN (deux manquantes) : `|| 0` en fait une égalité.
        0
      )
    case 'possedees':
      return Number(b.exemplaires > 0) - Number(a.exemplaires > 0)
  }
}

/** Les cartes à afficher, dans l'ordre. `cartes` doit être dans l'ordre des numéros
 * (celui de l'API) : c'est l'ordre du tri « Numéro », et celui des égalités. */
export function filtrerEtTrier(
  cartes: CarteDeCollection[],
  filtres: Filtres,
): CarteDeCollection[] {
  const recherche = normaliser(filtres.recherche)
  return (
    cartes
      .filter(
        (carte) =>
          (filtres.rarete === null || carte.rarity === filtres.rarete) &&
          garderSelonPossession(carte, filtres.possession) &&
          // Une carte manquante ne se trouve pas par son nom : il est caché (« ??? »).
          (recherche === '' ||
            (carte.exemplaires > 0 &&
              normaliser(carte.name).includes(recherche))),
      )
      // filter() a déjà fait une copie : sort() ne touche pas la liste reçue.
      .sort((a, b) => comparer(filtres.tri, a, b))
  )
}

// --- Compteurs --------------------------------------------------------------------------------

export type Compte = { possedees: number; total: number }

/** « 42 / 255 », au total et par rareté. Toujours sur TOUTES les cartes, pas sur celles
 * qu'affichent les filtres. */
export function compter(cartes: CarteDeCollection[]): {
  total: Compte
  parRarete: Record<Rarete, Compte>
} {
  const vide = (): Compte => ({ possedees: 0, total: 0 })
  const total = vide()
  const parRarete: Record<Rarete, Compte> = {
    COMMON: vide(),
    SPE: vide(),
    RARE: vide(),
    EPIC: vide(),
  }
  for (const carte of cartes) {
    const possedee = carte.exemplaires > 0 ? 1 : 0
    for (const compte of [total, parRarete[carte.rarity]]) {
      compte.total += 1
      compte.possedees += possedee
    }
  }
  return { total, parRarete }
}

/** Complétion en pourcentage, arrondie AU DIXIÈME INFÉRIEUR : 254 cartes sur 255 font
 * 99,6 %, et une collection presque complète n'affiche jamais 100 % par arrondi. Collection
 * sans aucune carte au catalogue : 0. */
export function pourcentage({ possedees, total }: Compte): number {
  if (total === 0) return 0
  // possedees * 1000 d'abord : on divise deux entiers, puis on coupe au pour-mille entier.
  return Math.floor((possedees * 1000) / total) / 10
}

/** « 71,4 % », écrit à la française. maximumFractionDigits : « 100 % » et « 0 % », sans
 * « ,0 ». Espace fine insécable avant %, le % ne passe jamais seul à la ligne. */
export function formaterPourcentage(valeur: number): string {
  return `${valeur.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}\u202f%`
}
