import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import {
  chances,
  dernieresGrossesCartes,
  ErreurApi,
  urlImage,
  type Rarete,
  type Stock,
} from './api'
import { useMiseEnPage } from './contexte'
import { formaterDuree, formaterIlYa, useMaintenant } from './temps'

/** Page d'accueil : les boosters du joueur, les chances de la 5e carte, et les dernières
 * grosses cartes tirées. */
export default function Accueil() {
  const { stock } = useMiseEnPage()
  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-8 md:px-8 md:py-12 lg:gap-8">
      {/* Téléphone et tablette : les blocs l'un sous l'autre. À partir de lg (1024 px) :
          côte à côte, les boosters prennent la place restante (flex-1), les chances une
          largeur fixe. Sans lg:items-…, une rangée flex étire ses enfants (stretch) : les
          deux blocs ont la même hauteur. */}
      <div className="flex flex-col gap-6 lg:flex-row lg:gap-8">
        <TesBoosters stock={stock} />
        <CinquiemeCarte />
      </div>
      {/* Toute la largeur, sous les boosters. */}
      <DernieresGrossesCartes />
    </main>
  )
}

/** Charge une donnée de l'API au premier affichage.
 *
 * Renvoie `donnees` (undefined tant que la réponse n'est pas arrivée) et `erreur` (null si
 * tout va bien). `charger` doit être une fonction définie hors du composant (comme
 * `chances` de api.ts) : elle n'est appelée qu'une fois.
 */
function useDonnees<T>(charger: () => Promise<T>) {
  const [donnees, setDonnees] = useState<T | undefined>(undefined)
  const [erreur, setErreur] = useState<string | null>(null)

  useEffect(() => {
    // Si la page est quittée avant la réponse, on l'ignore : pas de mise à jour d'un
    // composant qui n'est plus affiché.
    let actif = true
    charger().then(
      (valeur) => {
        if (actif) setDonnees(valeur)
      },
      (e: unknown) => {
        if (actif) {
          setErreur(e instanceof ErreurApi ? e.message : 'Erreur inattendue.')
        }
      },
    )
    return () => {
      actif = false
    }
  }, [charger])

  return { donnees, erreur }
}

// --- Tes boosters ---------------------------------------------------------------------------

const BLOC =
  'rounded-2xl border border-trait bg-linear-to-b from-calme/70 to-surface shadow-xl shadow-emeraude/5'
const BOUTON = 'self-start rounded-full px-12 py-3.5 font-semibold no-underline'

function TesBoosters({ stock }: { stock: Stock | null | undefined }) {
  const disponible = stock !== undefined && stock !== null && stock.stock > 0
  return (
    // Sur grand écran, le bloc prend la hauteur du bloc des chances, à côté (rangée flex) :
    // justify-center centre alors son contenu verticalement.
    <section
      aria-labelledby="titre-boosters"
      className={`${BLOC} flex flex-col justify-center p-6 md:p-10 lg:flex-1`}
    >
      {/* Téléphone : booster puis texte, l'un sous l'autre et centrés.
          À partir de sm (640 px) : côte à côte. sm:items-stretch étire la colonne de texte
          à la hauteur du booster, pour que son bouton, en dernier, finisse au niveau du bas
          du booster. Cette rangée a sa propre div (et pas la section) : si la section
          grandit, la rangée, elle, garde la hauteur du booster, et l'alignement tient. */}
      <div className="flex flex-col items-center gap-8 sm:flex-row sm:items-stretch">
        <VisuelBooster />

        <div className="flex flex-col gap-4 sm:flex-1">
          {/* sm:my-auto : des marges automatiques en haut ET en bas prennent toute la place
            libre de la colonne. Le texte reste centré verticalement, et le bouton qui le
            suit est poussé tout en bas. */}
          <div className="flex flex-col gap-4 sm:my-auto">
            <h1 id="titre-boosters" className="text-2xl font-bold md:text-3xl">
              Tes boosters
            </h1>

            {stock === undefined && <p className="text-discret">Chargement…</p>}
            {stock === null && (
              <p className="text-discret">
                Boosters indisponibles pour l’instant, réessaie dans un instant.
              </p>
            )}
            {stock !== undefined && stock !== null && (
              <>
                <p className="text-5xl leading-none font-bold">
                  <span className="text-accent tabular-nums">
                    {stock.stock}
                  </span>{' '}
                  <span className="text-xl font-medium">
                    {stock.stock > 1 ? 'disponibles' : 'disponible'}
                  </span>
                </p>
                <p className="text-discret">
                  {stock.prochaineRecharge === null ? (
                    'Stock plein'
                  ) : (
                    // key : un nouveau stock remonte le compte à rebours, et son horloge avec
                    // (même raison que la popup de la barre du haut).
                    <ProchaineRecharge
                      key={stock.prochaineRecharge.getTime()}
                      prochaineRecharge={stock.prochaineRecharge}
                    />
                  )}
                </p>
              </>
            )}
          </div>

          {disponible ? (
            // Un lien, pas un bouton : il mène à la page d'ouverture, qui ouvre le booster.
            // Rien n'est dépensé ici.
            <Link
              to="/ouverture"
              className={`${BOUTON} bg-accent text-sur-accent hover:bg-accent-survol`}
            >
              Ouvrir un booster
            </Link>
          ) : (
            // Un lien ne peut pas être désactivé : sans booster, c'est un bouton disabled
            // (grisé, ignoré au clic et annoncé « indisponible » par un lecteur d'écran).
            <button
              type="button"
              disabled
              className={`${BOUTON} cursor-not-allowed bg-calme text-discret`}
            >
              Ouvrir un booster
            </button>
          )}
        </div>
      </div>
    </section>
  )
}

function ProchaineRecharge({ prochaineRecharge }: { prochaineRecharge: Date }) {
  // Réaffiche le compte à rebours chaque seconde.
  const maintenant = useMaintenant()
  return (
    <>
      Prochain booster dans{' '}
      <strong className="text-encre tabular-nums">
        {formaterDuree(prochaineRecharge.getTime() - maintenant)}
      </strong>
    </>
  )
}

/** Visuel provisoire du booster : un sachet vert (le vrai arrivera plus tard). */
function VisuelBooster() {
  return (
    // aria-hidden : purement décoratif, le titre « Tes boosters » dit déjà de quoi il s'agit.
    // sm:self-start : le booster garde la hauteur que lui donne son format 3/4, au lieu
    // d'être étiré comme la colonne de texte (sm:items-stretch de sa rangée).
    <div
      aria-hidden="true"
      className="flex aspect-3/4 w-40 shrink-0 flex-col justify-between rounded-2xl border border-clair/40 bg-accent p-4 text-sur-accent shadow-lg shadow-emeraude/20 sm:self-start md:w-52"
    >
      <span className="text-xs font-semibold tracking-widest uppercase">
        Booster
      </span>
      <span className="text-xl leading-tight font-bold">
        ZEvent
        <br />
        Memory
      </span>
    </div>
  )
}

// --- Raretés --------------------------------------------------------------------------------

// Les noms affichés par le site d'origine (champ rarityLabel de data/cards/cards.json).
const NOM_RARETE: Record<Rarete, string> = {
  COMMON: 'Classique',
  SPE: 'Spé',
  RARE: 'Rare',
  EPIC: 'Épique',
}

// Classes de couleur de chaque rareté (couleurs dans @theme de index.css). Écrites en
// entier, jamais fabriquées (`text-${…}`) : Tailwind cherche les classes telles quelles dans
// le code, et ne générerait pas une classe assemblée au moment de l'exécution.
const COULEUR_RARETE: Record<Rarete, { texte: string; fond: string }> = {
  COMMON: { texte: 'text-classique', fond: 'bg-classique' },
  SPE: { texte: 'text-spe', fond: 'bg-spe' },
  RARE: { texte: 'text-rare', fond: 'bg-rare' },
  EPIC: { texte: 'text-epique-texte', fond: 'bg-epique' },
}

// --- Chances de la 5e carte -----------------------------------------------------------------

// 0,2 → « 20 % », 0,005 → « 0,5 % » : virgule et espace insécable à la française.
const POURCENT = new Intl.NumberFormat('fr-FR', {
  style: 'percent',
  maximumFractionDigits: 2,
})

function CinquiemeCarte() {
  const { donnees, erreur } = useDonnees(chances)
  return (
    <aside
      aria-labelledby="titre-chances"
      className={`${BLOC} flex flex-col gap-5 p-6 md:p-8 lg:w-96`}
    >
      {erreur !== null ? (
        <>
          <h2 id="titre-chances" className={TITRE_PETIT}>
            Chance par booster normal
          </h2>
          <p role="alert" className="text-erreur">
            {erreur}
          </p>
        </>
      ) : donnees === undefined ? (
        <>
          <h2 id="titre-chances" className={TITRE_PETIT}>
            Chance par booster normal
          </h2>
          <p className="text-discret">Chargement…</p>
        </>
      ) : (
        <>
          <EpiquesNonTirees restantes={donnees.epiquesNonTirees} />
          <h2 id="titre-chances" className={TITRE_PETIT}>
            Chance par booster normal
          </h2>
          <ul className="flex flex-col gap-3">
            {donnees.cinquiemeCarte.map(({ rarity, chance }) => (
              // Grille à 3 colonnes : nom (largeur fixe, pour que toutes les barres
              // partent du même endroit), barre (la place restante), pourcentage.
              <li
                key={rarity}
                className="grid grid-cols-[6.5rem_1fr_3.5rem] items-center gap-3"
              >
                <span
                  className={`flex items-center gap-2 font-medium ${COULEUR_RARETE[rarity].texte}`}
                >
                  {/* La pastille : décorative, le nom est écrit à côté. */}
                  <span
                    aria-hidden="true"
                    className={`size-2 shrink-0 rounded-full ${COULEUR_RARETE[rarity].fond}`}
                  />
                  {NOM_RARETE[rarity]}
                </span>
                {/* La barre : sa longueur EST le pourcentage (style, car la valeur vient
                    de l'API : impossible d'en faire une classe Tailwind). min-w-1 : une
                    chance de 1 % reste visible. Décorative : le chiffre est lu à côté. */}
                <span
                  aria-hidden="true"
                  className={`h-2 min-w-1 rounded-full ${COULEUR_RARETE[rarity].fond}`}
                  style={{ width: `${String(chance * 100)}%` }}
                />
                <span className="text-right tabular-nums">
                  {POURCENT.format(chance)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </aside>
  )
}

const TITRE_PETIT =
  'text-xs font-semibold tracking-widest text-discret uppercase'

function EpiquesNonTirees({ restantes }: { restantes: number }) {
  return (
    <div className="flex items-center gap-4 rounded-xl border border-epique/40 bg-calme/60 px-4 py-3">
      <IconeEventail />
      <p className="font-semibold">
        {restantes === 0 ? (
          'Toutes les épiques ont été tirées'
        ) : (
          <>
            <span className="text-xl text-epique-texte tabular-nums">
              {restantes}
            </span>{' '}
            {restantes > 1 ? 'épiques jamais tirées' : 'épique jamais tirée'}
          </>
        )}
      </p>
    </div>
  )
}

/** Trois cartes en éventail, aux couleurs des raretés : l'épique devant. */
function IconeEventail() {
  return (
    <svg viewBox="0 0 48 36" aria-hidden="true" className="h-9 w-12 shrink-0">
      {/* rotate(angle cx cy) : chaque carte pivote autour du bas de l'éventail. */}
      <rect
        x="10"
        y="4"
        width="16"
        height="24"
        rx="3"
        className="fill-spe"
        transform="rotate(-18 24 32)"
      />
      <rect x="16" y="3" width="16" height="24" rx="3" className="fill-rare" />
      <rect
        x="22"
        y="4"
        width="16"
        height="24"
        rx="3"
        className="fill-epique"
        transform="rotate(18 24 32)"
      />
    </svg>
  )
}

// --- Dernières grosses cartes ---------------------------------------------------------------

function DernieresGrossesCartes() {
  // cartes : undefined pendant le chargement.
  const { donnees: cartes, erreur } = useDonnees(dernieresGrossesCartes)
  // Fait avancer les « il y a 5 min » : une mise à jour par minute suffit.
  const maintenant = useMaintenant(60_000)

  return (
    <section
      aria-labelledby="titre-dernieres"
      className={`${BLOC} flex flex-col gap-5 p-6 md:p-8`}
    >
      <h2 id="titre-dernieres" className="text-xl font-bold">
        Dernières grosses cartes
      </h2>

      {erreur !== null ? (
        <p role="alert" className="text-erreur">
          {erreur}
        </p>
      ) : cartes === undefined ? (
        <p className="text-discret">Chargement…</p>
      ) : cartes.length === 0 ? (
        <p className="text-discret">
          Personne n’a encore tiré de rare ni d’épique. Ouvre un booster !
        </p>
      ) : (
        // Une rangée de cartes, qui défile à l'horizontale quand elle dépasse
        // (overflow-x-auto). snap : chaque glissement s'arrête pile au début d'une carte.
        // -mx-6 + px-6 : la rangée déborde jusqu'aux bords du bloc (marge négative de la
        // taille de son padding), pour que les cartes défilent sous ses bords au lieu
        // d'être coupées 24 px avant. tabIndex : une zone qui défile doit pouvoir
        // recevoir le focus, pour la faire défiler au clavier (flèches).
        <ul
          tabIndex={0}
          className="-mx-6 flex snap-x snap-mandatory scroll-px-6 gap-3 overflow-x-auto px-6 pb-2 focus-visible:outline-2 focus-visible:outline-accent md:-mx-8 md:scroll-px-8 md:gap-4 md:px-8"
        >
          {cartes.map((carte) => (
            // Une carte peut revenir plusieurs fois (doublons) : la clé combine la carte,
            // le joueur et l'heure, ce qui la rend unique en pratique.
            <li
              key={`${String(carte.cardId)}-${carte.username}-${String(carte.obtenueLe.getTime())}`}
              // shrink-0 + w-32 : en rangée, chaque carte garde sa largeur au lieu d'être
              // tassée pour tenir dans l'écran (c'est ce qui crée le défilement).
              className="flex w-32 shrink-0 snap-start flex-col gap-2 md:w-36"
            >
              {/* alt="" : le nom est écrit juste dessous, inutile de le faire lire deux
                  fois. loading="lazy" : l'image n'est chargée que si elle est visible. */}
              <img
                src={urlImage(carte.imageThumb)}
                alt=""
                loading="lazy"
                width={300}
                height={418}
                className="h-auto w-full rounded-lg border border-trait bg-calme"
              />
              <div className="flex min-w-0 flex-col gap-0.5">
                {/* break-words : un nom très long (« ZEVENT x COKOOOOOO ») passe à la
                    ligne au lieu de dépasser de la carte. */}
                <p className="text-sm break-words">
                  <strong>{carte.name}</strong>{' '}
                  <span className={COULEUR_RARETE[carte.rarity].texte}>
                    · {NOM_RARETE[carte.rarity]}
                  </span>
                  {carte.variant === 'unique' && (
                    <span className="ml-1.5 rounded-full degrade-accent px-2 py-0.5 text-xs font-semibold text-sur-accent">
                      Unique
                    </span>
                  )}
                </p>
                <p className="text-sm text-discret">
                  {/* Le joueur, un peu plus visible que l'heure : couleur du texte
                      principal au lieu du gris, et légèrement plus gras. */}
                  <span className="font-medium text-encre">
                    {carte.username}
                  </span>{' '}
                  ·{' '}
                  {/* <time> : la date exacte, lisible par les machines (et en bulle). */}
                  <time
                    dateTime={carte.obtenueLe.toISOString()}
                    title={carte.obtenueLe.toLocaleString('fr-FR')}
                  >
                    {formaterIlYa(maintenant - carte.obtenueLe.getTime())}
                  </time>
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
