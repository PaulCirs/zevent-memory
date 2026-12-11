import { useEffect, useId, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { urlImage, type CarteDeCollection } from './api'
import {
  compter,
  ecrireFiltres,
  ecrireMemoire,
  filtrerEtTrier,
  FILTRES_PAR_DEFAUT,
  formaterPourcentage,
  lireFiltres,
  POSSESSIONS,
  pourcentage,
  TRIS,
  type Filtres,
  type Possession,
  type Tri,
} from './filtresCollection'
import {
  COULEUR_RARETE,
  NOM_RARETE,
  NOM_RARETE_PLURIEL,
  ORDRE_RARETES,
} from './raretes'

type Props = {
  /** Toutes les cartes du catalogue, dans l'ordre des numéros (celui de l'API). */
  cartes: CarteDeCollection[]
  /** Adresse du détail d'une carte. Absent : les cartes ne sont pas cliquables. */
  lienCarte?: (carte: CarteDeCollection) => string
  /** Clé sous laquelle mémoriser les filtres (voir cleMemoireFiltres). Absente : rien
   * n'est mémorisé (Profil d'un autre joueur). */
  memoire?: string
}

/** Compteurs, filtres et grille d'une collection.
 *
 * Ne dépend pas du joueur connecté : il reçoit les cartes. Le Profil d'un joueur (étape 8)
 * le réutilisera, en lecture seule, avec la collection d'un autre.
 */
export default function VueCollection({ cartes, lienCarte, memoire }: Props) {
  // Les filtres sont dans l'URL (?rarete=EPIC&tri=obtention…) : voir filtresCollection.ts.
  const [params, setParams] = useSearchParams()
  const filtres = lireFiltres(params)
  // Réécrits par ecrireFiltres : seuls nos filtres, valides, sans les valeurs par défaut.
  const filtresEcrits = ecrireFiltres(filtres).toString()

  // Mémorise les filtres à chaque changement, y compris quand ils reviennent à zéro (chaîne
  // vide) : le joueur qui a tout retiré ne retrouve pas d'anciens filtres en revenant. Dans
  // un effet, pas dans changer() : les filtres changent aussi par l'adresse (bouton Retour,
  // lien), et ceux-là doivent être mémorisés aussi.
  useEffect(() => {
    if (memoire !== undefined) ecrireMemoire(memoire, filtresEcrits)
  }, [memoire, filtresEcrits])

  function changer(modif: Partial<Filtres>) {
    // replace : un changement de filtre REMPLACE l'adresse au lieu d'en empiler une
    // nouvelle. Sinon, le bouton Retour défilerait chaque lettre tapée dans la recherche
    // avant de quitter la page.
    setParams(ecrireFiltres({ ...filtres, ...modif }), { replace: true })
  }

  const affichees = filtrerEtTrier(cartes, filtres)
  const { total, parRarete } = compter(cartes)

  return (
    <div className="flex flex-col gap-8">
      <Compteurs total={total} parRarete={parRarete} />
      <BarreDeFiltres filtres={filtres} changer={changer} />

      {/* aria-live : un lecteur d'écran annonce le nouveau nombre quand un filtre change. */}
      <p aria-live="polite" className="text-sm text-discret">
        {affichees.length} {affichees.length > 1 ? 'cartes' : 'carte'}
      </p>

      {affichees.length === 0 ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-discret">
            Aucune carte ne correspond à ces filtres.
          </p>
          <button
            type="button"
            className="rounded-full border border-trait px-5 py-2 hover:bg-calme"
            onClick={() => {
              changer(FILTRES_PAR_DEFAUT)
            }}
          >
            Tout afficher
          </button>
        </div>
      ) : (
        // auto-fill + minmax : autant de colonnes de 8,5 rem (136 px) minimum que la largeur
        // en permet (11 rem, 176 px, à partir de md), qui se partagent la place restante
        // (1fr). Pas besoin de choisir un nombre de colonnes par taille d'écran : 2 sur un
        // téléphone, 7 sur un grand écran.
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-x-3 gap-y-5 md:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] md:gap-x-4">
          {affichees.map((carte) => (
            <li key={carte.cardId}>
              <CarteDeLaGrille carte={carte} lien={lienCarte?.(carte)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// --- Compteurs --------------------------------------------------------------------------------

// Une zone de l'encadré. Les traits de séparation sont des bordures : à gauche sur une
// ligne (sm et plus), au-dessus quand la zone passe en dessous (téléphone).
const ZONE = 'flex px-5 py-3'

function Compteurs({ total, parRarete }: ReturnType<typeof compter>) {
  const complete = pourcentage(total)
  return (
    // Téléphone : grille de 2 colonnes, total et pourcentage côte à côte, raretés en
    // dessous sur toute la largeur. sm et plus : une seule ligne, encadré collé à droite
    // (self-end) et de la largeur de son contenu (w-fit), pas de celle de la page.
    <div className="grid grid-cols-2 rounded-2xl border border-trait bg-surface/80 font-extrabold tabular-nums sm:flex sm:w-fit sm:self-end">
      <p className={`${ZONE} items-center text-3xl`}>
        <span>
          {total.possedees}
          <span className="text-total">/{total.total}</span>
          <span className="sr-only"> cartes possédées</span>
        </span>
      </p>

      <div
        className={`${ZONE} flex-col justify-center gap-2 border-l border-trait`}
      >
        {/* Chiffre en vert uni (règle : pas de dégradé sur un chiffre), la barre seule en
            dégradé. */}
        <p className="text-3xl text-accent">
          {formaterPourcentage(complete)}
          <span className="sr-only"> de complétion</span>
        </p>
        {/* La barre répète le pourcentage écrit juste au-dessus : cachée aux lecteurs
            d'écran (aria-hidden), qui l'annonceraient en double. */}
        <div aria-hidden className="h-1.5 rounded-full bg-calme">
          {/* Le dégradé couvre TOUT le rail (w-full), et clip-path n'en montre que la
              partie remplie (il coupe la droite de 100 - complete %) : la couleur au bout
              de la barre dit où on en est, vert au début, citron presque complète. */}
          <div
            className="h-full w-full rounded-full bg-linear-to-r from-accent to-citron"
            style={{
              clipPath: `inset(0 ${String(100 - complete)}% 0 0 round 9999px)`,
            }}
          />
        </div>
      </div>

      {/* Des plus courantes aux plus rares, comme les boutons de rareté. Sans nom écrit :
          la couleur dit la rareté. Le nom reste pour les lecteurs d'écran (sr-only) et au
          survol (title). */}
      <ul
        aria-label="Par rareté"
        className={`${ZONE} col-span-2 flex-wrap items-center justify-around gap-x-5 gap-y-1 border-t border-trait text-xl sm:justify-start sm:border-t-0 sm:border-l`}
      >
        {ORDRE_RARETES.map((rarete) => (
          <li key={rarete} title={NOM_RARETE_PLURIEL[rarete]}>
            <span className="sr-only">{NOM_RARETE_PLURIEL[rarete]} </span>
            <span className={COULEUR_RARETE[rarete].texte}>
              {parRarete[rarete].possedees}
            </span>
            <span className="text-total">/{parRarete[rarete].total}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

// --- Filtres ----------------------------------------------------------------------------------

const CHAMP =
  'rounded-lg border border-contour bg-fond px-3 py-2 text-encre focus-visible:outline-2 focus-visible:outline-accent'
const ETIQUETTE = 'text-sm font-semibold'

function BarreDeFiltres({
  filtres,
  changer,
}: {
  filtres: Filtres
  changer: (modif: Partial<Filtres>) => void
}) {
  // useId : des id uniques dans la page, pour relier chaque <label> à son champ, même si
  // le composant est affiché deux fois.
  const id = useId()

  return (
    <div className="flex flex-wrap items-end gap-4">
      <div className="flex min-w-48 flex-1 flex-col gap-1.5">
        <label htmlFor={`${id}-recherche`} className={ETIQUETTE}>
          Rechercher
        </label>
        <input
          id={`${id}-recherche`}
          type="search"
          placeholder="Nom de la carte"
          value={filtres.recherche}
          onChange={(e) => {
            changer({ recherche: e.target.value })
          }}
          className={CHAMP}
        />
      </div>

      {/* role="group" + aria-label : un lecteur d'écran annonce « Rareté » avant les
          boutons. aria-pressed : chaque bouton dit s'il est enfoncé (filtre actif). */}
      <div role="group" aria-label="Rareté" className="flex flex-wrap gap-1.5">
        <BoutonRarete
          actif={filtres.rarete === null}
          onClick={() => {
            changer({ rarete: null })
          }}
        >
          Toutes
        </BoutonRarete>
        {/* Des plus courantes aux plus rares (l'ordre de ORDRE_RARETES). */}
        {ORDRE_RARETES.map((rarete) => (
          <BoutonRarete
            key={rarete}
            actif={filtres.rarete === rarete}
            onClick={() => {
              changer({ rarete })
            }}
          >
            {NOM_RARETE_PLURIEL[rarete]}
          </BoutonRarete>
        ))}
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-possession`} className={ETIQUETTE}>
          Afficher
        </label>
        <select
          id={`${id}-possession`}
          value={filtres.possession}
          onChange={(e) => {
            // La valeur vient de nos <option> : c'est forcément une Possession.
            changer({ possession: e.target.value as Possession })
          }}
          className={CHAMP}
        >
          {POSSESSIONS.map((p) => (
            <option key={p.valeur} value={p.valeur}>
              {p.nom}
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-tri`} className={ETIQUETTE}>
          Trier par
        </label>
        <select
          id={`${id}-tri`}
          value={filtres.tri}
          onChange={(e) => {
            changer({ tri: e.target.value as Tri })
          }}
          className={CHAMP}
        >
          {TRIS.map((t) => (
            <option key={t.valeur} value={t.valeur}>
              {t.nom}
            </option>
          ))}
        </select>
      </div>
    </div>
  )
}

function BoutonRarete({
  actif,
  onClick,
  children,
}: {
  actif: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={actif}
      onClick={onClick}
      className={`rounded-full border px-4 py-2 text-sm ${
        actif
          ? 'border-accent bg-accent font-semibold text-sur-accent'
          : 'border-trait hover:bg-calme'
      }`}
    >
      {children}
    </button>
  )
}

// --- Une carte de la grille -------------------------------------------------------------------

function CarteDeLaGrille({
  carte,
  lien,
}: {
  carte: CarteDeCollection
  lien: string | undefined
}) {
  const manquante = carte.exemplaires === 0
  const contenu = (
    <>
      <div className="relative">
        {/* alt="" : le nom est écrit dessous. loading="lazy" : avec 255 cartes, seules
            les images visibles (ou presque) sont chargées. width/height : le navigateur
            réserve la place avant le chargement, la grille ne saute pas. */}
        <img
          src={urlImage(carte.imageThumb)}
          alt=""
          loading="lazy"
          width={300}
          height={418}
          className={`h-auto w-full rounded-lg bg-calme transition-transform group-hover:-translate-y-1 ${
            manquante ? 'opacity-35 grayscale' : ''
          }`}
        />
        {carte.unique && (
          <span className="absolute top-1.5 left-1.5 rounded-full degrade-accent px-2 py-0.5 text-xs font-semibold text-sur-accent shadow">
            Unique
          </span>
        )}
        {carte.exemplaires > 1 && (
          <span className="absolute top-1.5 right-1.5 rounded-full bg-fond/85 px-2 py-0.5 text-xs font-semibold shadow">
            <span className="sr-only">Exemplaires : </span>×{carte.exemplaires}
          </span>
        )}
      </div>
      <div className="flex min-w-0 flex-col">
        {/* Carte manquante : son nom est caché (règle du jeu), l'API l'envoie quand même. */}
        <p
          className={`text-sm break-words ${manquante ? 'text-discret' : 'font-semibold'}`}
        >
          {manquante ? '???' : carte.name}
        </p>
        <p className="text-xs text-discret">
          #{carte.number} ·{' '}
          <span className={COULEUR_RARETE[carte.rarity].texte}>
            {NOM_RARETE[carte.rarity]}
          </span>
        </p>
      </div>
    </>
  )

  const classes = 'group flex flex-col gap-1.5'
  return lien === undefined ? (
    <div className={classes}>{contenu}</div>
  ) : (
    <Link
      to={lien}
      className={`${classes} rounded-lg no-underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent`}
    >
      {contenu}
    </Link>
  )
}
