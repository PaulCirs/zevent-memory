import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent,
} from 'react'
import { Link } from 'react-router'
import {
  ErreurApi,
  ouvrirBooster,
  stockBoosters,
  urlImage,
  type CarteOuverte,
  type Ouverture as ResultatOuverture,
  type Stock,
} from './api'
import { useMiseEnPage } from './contexte'
import {
  COULEUR_RARETE,
  NOM_RARETE,
  NOM_RARETE_PLURIEL,
  ORDRE_RARETES,
} from './raretes'
import { formaterDuree, useMaintenant } from './temps'
import VisuelBooster from './VisuelBooster'

/** Durée de l'animation du booster qui s'ouvre, en ms : la fin de sa dernière étape
 * (les cartes qui avancent) dans effets.css. La 1re carte n'apparaît qu'une fois
 * l'animation finie. */
export const DUREE_OUVERTURE = 2200

/** Durée de la 1re étape, la découpe du booster (effets.css). Ouvert par un glissement, le
 * booster est déjà découpé (par le doigt) : l'animation saute cette étape, et dure donc
 * DUREE_OUVERTURE − DUREE_DECOUPE. */
export const DUREE_DECOUPE = 350

/** Durée de l'animation de la carte qui s'en va vers la droite, en ms : la même que
 * .carte-sortante dans effets.css. La carte suivante n'arrive qu'après. */
export const DUREE_SORTIE = 180

/** Au-delà de ce déplacement (en px), un appui n'est plus un simple clic : relâché avant le
 * seuil, c'est un glissement abandonné, et le clic qui suit est ignoré. */
const TOLERANCE_CLIC = 10

/** Les étapes de la page. Un seul état qui dit où on en est, plutôt que plusieurs booléens
 * (« ouvert », « en cours »…) qui pourraient se contredire. */
type Etape =
  /** Le booster fermé, avec éventuellement l'erreur de la dernière tentative. */
  | { nom: 'ferme'; erreur: string | null }
  /** L'animation joue pendant que le serveur tire les cartes. */
  | { nom: 'ouverture' }
  /** Les cartes une par une : `index` = la carte affichée (0 à 4). `retournee` : face
   * visible ; fausse quand « Dernière carte » amène sur une carte encore face cachée, que
   * le joueur retourne lui-même. */
  | {
      nom: 'revelation'
      ouverture: ResultatOuverture
      index: number
      retournee: boolean
    }
  | { nom: 'recapitulatif'; ouverture: ResultatOuverture }

const attendre = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })

/** Demande au navigateur de télécharger les images dès maintenant : pendant la révélation,
 * elles sont déjà là au lieu d'apparaître morceau par morceau. */
function prechargerImages(cartes: CarteOuverte[]) {
  for (const carte of cartes) {
    const image = new Image()
    image.src = urlImage(carte.imageLarge)
  }
}

/** Page /ouverture : le booster fermé, puis ses 5 cartes une par une, puis le récapitulatif.
 *
 * Rien n'est dépensé à l'affichage : seule l'ouverture (clic, bouton ou glissement) appelle
 * POST /api/boosters/open. Recharger la page repart donc d'un booster fermé, sans rien
 * dépenser ; rechargée pendant la révélation, les cartes déjà tirées restent acquises
 * (le serveur les a enregistrées avant de répondre).
 */
export default function Ouverture() {
  const { stock, mettreAJourStock } = useMiseEnPage()
  const [etape, setEtape] = useState<Etape>({ nom: 'ferme', erreur: null })
  // Un ref et pas un état : il doit changer IMMÉDIATEMENT, pour qu'un double clic (ou le
  // clic qui suit un glissement) ne lance pas deux ouvertures. Un état ne serait à jour
  // qu'au prochain affichage.
  const enCours = useRef(false)

  const disponible = stock !== undefined && stock !== null && stock.stock > 0

  /** `dejaDecoupe` : ouvert par un glissement, la découpe est déjà faite. */
  async function ouvrir(dejaDecoupe: boolean) {
    if (enCours.current || !disponible) {
      return
    }
    enCours.current = true
    setEtape({ nom: 'ouverture' })
    try {
      // Les deux en même temps : la requête part tout de suite, et on attend à la fois sa
      // réponse et la fin de l'animation. Si le serveur répond en erreur, Promise.all
      // échoue aussitôt, sans attendre l'animation.
      const [resultat] = await Promise.all([
        ouvrirBooster(),
        attendre(DUREE_OUVERTURE - (dejaDecoupe ? DUREE_DECOUPE : 0)),
      ])
      // La barre du haut affiche aussitôt le nouveau stock.
      mettreAJourStock(resultat.stock)
      prechargerImages(resultat.cartes)
      setEtape({
        nom: 'revelation',
        ouverture: resultat,
        index: 0,
        retournee: true,
      })
    } catch (e) {
      setEtape({
        nom: 'ferme',
        erreur: e instanceof ErreurApi ? e.message : 'Erreur inattendue.',
      })
      if (e instanceof ErreurApi && e.status === 409) {
        // Le serveur dit qu'il n'y a plus de booster : notre compteur était faux (ouverture
        // dans un autre onglet, par exemple). On le recharge pour griser le booster.
        stockBoosters().then(mettreAJourStock, () => {
          // Échec : on garde l'ancien compteur, le message d'erreur suffit.
        })
      }
    } finally {
      enCours.current = false
    }
  }

  // Changer de carte pendant la révélation. useCallback : la MÊME fonction d'un affichage à
  // l'autre. Revelation la programme après l'animation de sortie (dans un useEffect qui
  // dépend d'elle) : une nouvelle fonction à chaque affichage relancerait ce minuteur.
  // D'où aussi la mise à jour « fonctionnelle » (à partir de l'état précédent), qui
  // n'a pas besoin de lire `etape` ici.
  const allerA = useCallback((index: number, retournee: boolean) => {
    setEtape((avant) =>
      avant.nom === 'revelation' ? { ...avant, index, retournee } : avant,
    )
  }, [])

  return (
    // flex-1 : la page prend toute la hauteur sous la barre du haut (MiseEnPage est une
    // colonne flex), et justify-center y centre son contenu verticalement, au lieu de le
    // laisser collé en haut avec un grand vide dessous. w-full : sans lui, mx-auto dans une
    // colonne flex réduirait la page à la largeur de son contenu.
    <main className="mx-auto flex w-full max-w-page flex-1 flex-col items-center justify-center gap-4 px-4 py-6 md:px-8 md:py-8">
      {/* Titre pour les lecteurs d'écran (sr-only : invisible à l'écran), le même à toutes
          les étapes. À l'écran, la page parle d'elle-même. */}
      <h1 className="sr-only">Ouverture d’un booster</h1>

      {(etape.nom === 'ferme' || etape.nom === 'ouverture') && (
        <BoosterFerme
          stock={stock}
          disponible={disponible}
          sOuvre={etape.nom === 'ouverture'}
          erreur={etape.nom === 'ferme' ? etape.erreur : null}
          onOuvrir={(dejaDecoupe) => void ouvrir(dejaDecoupe)}
        />
      )}

      {etape.nom === 'revelation' && (
        <Revelation
          ouverture={etape.ouverture}
          index={etape.index}
          retournee={etape.retournee}
          onAller={allerA}
          onTermine={() => {
            setEtape({ nom: 'recapitulatif', ouverture: etape.ouverture })
          }}
        />
      )}

      {etape.nom === 'recapitulatif' && (
        <Recapitulatif
          ouverture={etape.ouverture}
          stock={stock}
          onAutre={() => {
            setEtape({ nom: 'ferme', erreur: null })
          }}
        />
      )}
    </main>
  )
}

// --- Le booster fermé -----------------------------------------------------------------------

const BOUTON = 'rounded-full px-10 py-3.5 font-semibold no-underline'
const BOUTON_PRINCIPAL = `${BOUTON} bg-accent text-sur-accent hover:bg-accent-survol disabled:cursor-not-allowed disabled:bg-calme disabled:text-discret`
const BOUTON_SECONDAIRE = `${BOUTON} border border-trait hover:bg-calme`

function BoosterFerme({
  stock,
  disponible,
  sOuvre,
  erreur,
  onOuvrir,
}: {
  stock: Stock | null | undefined
  disponible: boolean
  /** L'animation d'ouverture est en cours. */
  sOuvre: boolean
  erreur: string | null
  /** `dejaDecoupe` : vrai quand c'est un glissement qui a découpé le booster. */
  onOuvrir: (dejaDecoupe: boolean) => void
}) {
  // Glissement en cours : d'où il est parti (null si aucun). Un ref : seuls les
  // gestionnaires d'événements le lisent, l'affichage n'en dépend pas.
  const depart = useRef<{
    x: number
    pointeur: number
    largeur: number
  } | null>(null)
  // Ce que l'affichage, lui, doit connaître : un glissement est-il en cours, où en est la
  // découpe (de 0, rien, à 1, coupé d'un bord à l'autre), et dans quel sens elle avance.
  const [glisse, setGlisse] = useState(false)
  const [decoupe, setDecoupe] = useState(0)
  const [sens, setSens] = useState<'droite' | 'gauche'>('droite')
  // Vrai après un glissement : le navigateur envoie quand même un « click » au relâchement,
  // qu'il faut alors ignorer.
  const ignorerClic = useRef(false)

  const actif = disponible && !sOuvre

  // Pointer events : un seul code pour la souris, le doigt et le stylet.
  function appui(e: PointerEvent<HTMLDivElement>) {
    if (!actif) {
      return
    }
    depart.current = {
      x: e.clientX,
      pointeur: e.pointerId,
      // Largeur du booster à l'écran, en px (208 ou 256 selon l'écran) : la distance à
      // glisser pour le couper d'un bord à l'autre. Mesurée maintenant, car elle dépend
      // de la taille de l'écran. Au moins 1, pour ne jamais diviser par 0.
      largeur: Math.max(e.currentTarget.getBoundingClientRect().width, 1),
    }
    ignorerClic.current = false
    setGlisse(true)
    setDecoupe(0)
    // « Capture » : les mouvements suivants arrivent à cet élément même si le pointeur en
    // sort (glissement rapide à la souris). jsdom (les tests) ne la connaît pas.
    if ('setPointerCapture' in e.currentTarget) {
      e.currentTarget.setPointerCapture(e.pointerId)
    }
  }

  function mouvement(e: PointerEvent<HTMLDivElement>) {
    if (depart.current?.pointeur !== e.pointerId) {
      return // pas d'appui en cours, ou un autre doigt
    }
    const dx = e.clientX - depart.current.x
    // La découpe avance exactement comme le doigt : 50 px de glissement = 50 px de ligne.
    // Elle s'exprime en part du booster (scaleX), d'où la division par sa largeur. Vers
    // la gauche, elle part du bord droit.
    const avancee = Math.min(Math.abs(dx) / depart.current.largeur, 1)
    setDecoupe(avancee)
    setSens(dx >= 0 ? 'droite' : 'gauche')
    if (avancee === 1) {
      // Coupé jusqu'au bout : le booster s'ouvre aussitôt, sans attendre qu'on relâche.
      // Le glissement est fini ; le relâchement et le clic qui suivent sont ignorés.
      depart.current = null
      ignorerClic.current = true
      setGlisse(false)
      onOuvrir(true)
    }
  }

  function relache(e: PointerEvent<HTMLDivElement>) {
    if (depart.current?.pointeur !== e.pointerId) {
      return // glissement déjà fini (le booster s'ouvre), ou un autre doigt
    }
    const distance = Math.abs(e.clientX - depart.current.x)
    depart.current = null
    setGlisse(false)
    // Lâché avant la fin : la découpe se referme (le joueur a changé d'avis).
    setDecoupe(0)
    if (distance > TOLERANCE_CLIC) {
      // Glissement abandonné en route : ce n'est pas un clic.
      ignorerClic.current = true
    }
  }

  function annule() {
    // Le système a repris la main (appel entrant, geste du navigateur…) : on lâche tout.
    depart.current = null
    setGlisse(false)
    setDecoupe(0)
  }

  /** Ouverture par un clic (sur le booster ou le bouton) : l'animation commence par la
   * découpe. Remise à zéro d'abord : un glissement précédent (ouverture en erreur) a pu
   * laisser la découpe à 1. */
  function ouvrirSansGlisser() {
    setDecoupe(0)
    onOuvrir(false)
  }

  // La découpe affichée : celle du doigt pendant un glissement, et pendant l'ouverture
  // qu'il a déclenchée. Sinon aucune : si l'ouverture échoue, le booster réapparaît entier.
  const decoupeAffichee = glisse || sOuvre ? decoupe : 0

  return (
    <section
      aria-label="Booster"
      className="flex flex-col items-center gap-6 py-2 md:py-6"
    >
      {/* Le booster lui-même réagit au clic et au glissement. Pour le clavier et les
          lecteurs d'écran, le bouton en dessous fait la même chose : cette zone est donc
          masquée (aria-hidden), comme un doublon purement visuel.
          touch-none : sur téléphone, glisser le doigt dessus ne fait pas défiler la page. */}
      <div
        aria-hidden="true"
        data-testid="booster"
        onPointerDown={appui}
        onPointerMove={mouvement}
        onPointerUp={relache}
        onPointerCancel={annule}
        onClick={() => {
          if (ignorerClic.current) {
            ignorerClic.current = false
            return
          }
          ouvrirSansGlisser()
        }}
        // booster-deja-decoupe : ouvert par un glissement, l'animation saute l'étape de
        // la découpe ; booster-vers-gauche : découpé vers la gauche, le haut s'envole de
        // ce côté (effets.css).
        className={`touch-none ${actif ? 'cursor-grab active:cursor-grabbing' : ''} ${sOuvre ? 'booster-s-ouvre' : ''} ${sOuvre && decoupe === 1 ? 'booster-deja-decoupe' : ''} ${sOuvre && decoupe === 1 && sens === 'gauche' ? 'booster-vers-gauche' : ''} ${!disponible && !sOuvre ? 'opacity-40 grayscale' : ''}`}
      >
        <BoosterEnDeux decoupe={decoupeAffichee} sens={sens} glisse={glisse} />
      </div>

      <div className="flex min-h-14 flex-col items-center gap-1 text-center">
        <MessageStock stock={stock} disponible={disponible} />
      </div>

      {/* Pendant l'animation, le bouton disparaît : il n'y a plus rien à ouvrir. Sa place
          reste réservée (h-13, la hauteur du bouton) : sans elle, la page, centrée en
          hauteur, raccourcirait d'un coup et le booster sauterait pendant son ouverture. */}
      <div className="flex h-13 items-center">
        {!sOuvre && (
          <button
            type="button"
            disabled={!actif}
            onClick={ouvrirSansGlisser}
            className={BOUTON_PRINCIPAL}
          >
            Ouvrir le booster
          </button>
        )}
      </div>

      {erreur !== null && (
        <p role="alert" className="text-erreur">
          {erreur}
        </p>
      )}
    </section>
  )
}

/** Le booster, prêt à être ouvert par le haut : deux morceaux superposés et, cachées
 * dedans, les cartes (face cachée).
 *
 * Les deux morceaux sont deux copies du même visuel, chacune coupée par clip-path
 * (effets.css) : le haut garde le bandeau du dessus, le bas le reste. Fermé, on ne voit
 * pas la différence avec un booster entier. Pendant l'ouverture (classe booster-s-ouvre
 * sur la zone qui l'entoure), chaque morceau a sa propre animation : la découpe, le haut
 * qui s'en va, les cartes qui sortent, le bas qui descend, les cartes qui avancent.
 *
 * z-… : l'ordre d'empilement. Les cartes sont derrière les deux morceaux (opaques), qui
 * les cachent tant que le booster est fermé.
 */
function BoosterEnDeux({
  decoupe,
  sens,
  glisse,
}: {
  /** Avancée de la découpe faite au doigt : 0 (rien) à 1 (d'un bord à l'autre). */
  decoupe: number
  /** Vers où avance la découpe : elle part du bord opposé. */
  sens: 'droite' | 'gauche'
  /** Un glissement est en cours : la ligne suit le doigt sans délai. */
  glisse: boolean
}) {
  return (
    // relative : les morceaux et les cartes (absolute) se placent sur le booster.
    <div className="relative w-52 md:w-64">
      {/* La pile de cartes : 85 % de la largeur du booster, posée au fond. Trois dos
          légèrement décalés suffisent à faire une pile. */}
      <div className="booster-cartes absolute inset-x-[7.5%] bottom-[3%] z-0">
        <DosPetit className="absolute inset-0 translate-x-1.5 -translate-y-1.5" />
        <DosPetit className="absolute inset-0 translate-x-0.75 -translate-y-0.75" />
        <DosPetit className="relative" />
      </div>
      <div className="booster-bas relative z-10">
        <VisuelBooster className="w-full" />
      </div>
      <div className="booster-haut absolute inset-0 z-20">
        <VisuelBooster className="w-full" />
      </div>
      {/* La ligne de découpe, juste sous le bandeau du haut (18 % de la hauteur, comme
          les clip-path d'effets.css). Sa longueur suit le doigt (scaleX : 0,5 = à moitié
          du booster), d'où style : la valeur change à chaque mouvement. Hors glissement
          (doigt relâché trop tôt), elle se rétracte en douceur (transition).
          Pendant l'ouverture, l'animation de découpe part de cette longueur : déjà
          complète après un glissement, de 0 après un clic. */}
      <span
        className={`booster-decoupe absolute inset-x-0 top-[18%] z-30 h-0.5 bg-encre ${glisse ? '' : 'transition-transform duration-300'}`}
        style={{
          transform: `scaleX(${String(decoupe)})`,
          transformOrigin: sens === 'droite' ? 'left' : 'right',
        }}
      />
    </div>
  )
}

/** Un dos de carte en petit, pour la pile du booster. */
function DosPetit({ className }: { className: string }) {
  return (
    <div
      className={`flex aspect-800/1116 w-full items-center justify-center rounded-md border border-fond/60 bg-accent text-center text-xs leading-tight font-bold text-sur-accent shadow-md ${className}`}
    >
      ZEvent
      <br />
      Memory
    </div>
  )
}

function MessageStock({
  stock,
  disponible,
}: {
  stock: Stock | null | undefined
  disponible: boolean
}) {
  if (stock === undefined) {
    return <p className="text-discret">Chargement…</p>
  }
  if (stock === null) {
    return (
      <p className="text-discret">
        Boosters indisponibles pour l’instant, réessaie dans un instant.
      </p>
    )
  }
  if (disponible) {
    return (
      <p className="text-discret">
        Clique sur le booster ou fais-le glisser pour l’ouvrir.
      </p>
    )
  }
  return (
    <>
      <p className="font-semibold">Plus de booster pour l’instant.</p>
      {stock.prochaineRecharge !== null && (
        // key : un nouveau stock remonte le compte à rebours (même raison qu'à l'accueil).
        <ProchainBooster
          key={stock.prochaineRecharge.getTime()}
          prochaineRecharge={stock.prochaineRecharge}
        />
      )}
    </>
  )
}

function ProchainBooster({ prochaineRecharge }: { prochaineRecharge: Date }) {
  const maintenant = useMaintenant()
  return (
    // L'heure est celle de l'horloge du joueur : « 14:05 ».
    <p className="text-discret">
      Prochain booster à{' '}
      <time dateTime={prochaineRecharge.toISOString()}>
        {prochaineRecharge.toLocaleTimeString('fr-FR', {
          hour: '2-digit',
          minute: '2-digit',
        })}
      </time>
      , dans{' '}
      <strong className="text-encre tabular-nums">
        {formaterDuree(prochaineRecharge.getTime() - maintenant)}
      </strong>
    </p>
  )
}

// --- La révélation, carte par carte ---------------------------------------------------------

// Haute de 52 % de l'écran au plus (26rem) : en 1280×800, la page tient sans défiler.
const HAUTEUR_GRANDE_CARTE = 'h-[min(52vh,26rem)]'

function Revelation({
  ouverture,
  index,
  retournee,
  onAller,
  onTermine,
}: {
  ouverture: ResultatOuverture
  index: number
  retournee: boolean
  onAller: (index: number, retournee: boolean) => void
  onTermine: () => void
}) {
  const { cartes } = ouverture
  const carte = cartes[index]
  const derniere = index === cartes.length - 1
  const golden = ouverture.typeBooster === 'golden'

  // La carte où l'on va, pendant que la carte actuelle s'en va (animation de sortie) ;
  // null hors de ce court moment.
  const [destination, setDestination] = useState<{
    index: number
    retournee: boolean
  } | null>(null)

  // À la fin de l'animation de sortie, on passe à la destination. Un minuteur plutôt que
  // l'événement animationend : celui-ci n'arrive jamais si l'animation est coupée
  // (mouvements réduits), ni dans les tests (jsdom n'anime rien). Le nettoyage annule le
  // minuteur si la page est quittée entre-temps.
  useEffect(() => {
    if (destination === null) {
      return
    }
    const minuteur = setTimeout(() => {
      setDestination(null)
      onAller(destination.index, destination.retournee)
    }, DUREE_SORTIE)
    return () => {
      clearTimeout(minuteur)
    }
  }, [destination, onAller])

  /** Fait partir la carte actuelle vers la droite, puis affiche la carte `cible`. */
  function partirVers(cible: number, cibleRetournee: boolean) {
    if (destination === null) {
      setDestination({ index: cible, retournee: cibleRetournee })
    }
    // Sinon, une sortie est déjà en cours (double clic) : on l'ignore.
  }

  /** Clic sur la carte ou sur le bouton principal : retourne la carte si elle est face
   * cachée, sinon passe à la suivante (déjà retournée), ou au récapitulatif après la 5e. */
  function avancer() {
    if (destination !== null) {
      return // la carte est en train de partir
    }
    if (!retournee) {
      onAller(index, true) // même carte, retournée sur place : pas de sortie
    } else if (derniere) {
      onTermine()
    } else {
      partirVers(index + 1, true)
    }
  }

  const action = !retournee
    ? { carte: 'Carte face cachée, la retourner', bouton: 'Retourner la carte' }
    : derniere
      ? { carte: 'Passer au récapitulatif', bouton: 'Voir le récapitulatif' }
      : { carte: 'Révéler la carte suivante', bouton: 'Carte suivante' }

  return (
    <section
      aria-label="Révélation des cartes"
      className="flex w-full flex-col items-center gap-4"
    >
      <div className="flex flex-wrap items-center justify-center gap-3">
        {golden && <BadgeGolden />}
        <p className="font-medium text-discret tabular-nums">
          Carte {index + 1} sur {cartes.length}
        </p>
        {/* Une pastille par carte : remplie pour celles déjà vues. Décoratif, le texte à
            côté dit déjà où on en est. */}
        <span aria-hidden="true" className="flex gap-1.5">
          {cartes.map((c, i) => (
            <span
              key={c.position}
              className={`size-2 rounded-full ${i <= index ? 'bg-accent' : 'bg-trait'}`}
            />
          ))}
        </span>
      </div>

      {/* Un clic sur la carte fait comme le bouton principal. Le bouton reste le même d'une
          carte à l'autre (il garde le focus clavier) ; seul son contenu change. */}
      <button
        type="button"
        onClick={avancer}
        aria-label={action.carte}
        className="rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
      >
        {/* key : une carte, ou la même une fois retournée, = un nouvel élément, donc
            l'animation de retournement rejoue. Face cachée, pas d'animation : la carte
            n'a pas encore été retournée. Pendant la sortie, la classe change (et
            l'animation avec) : la carte file vers la droite. */}
        <div
          key={`${String(carte.position)}-${String(retournee)}`}
          className={
            destination !== null
              ? 'carte-sortante'
              : retournee
                ? 'carte-revelee'
                : ''
          }
        >
          {retournee ? (
            <VisuelCarte
              carte={carte}
              golden={golden}
              // La largeur suit la hauteur, via le format de l'image (w-auto).
              tailleImage={`${HAUTEUR_GRANDE_CARTE} w-auto`}
            />
          ) : (
            <DosCarte golden={golden} />
          )}
        </div>
      </button>

      {retournee ? (
        <NomCarte carte={carte} grand />
      ) : (
        // Même hauteur que le nom et la rareté (min-h-14, comme NomCarte en grand), pour
        // que les boutons ne sautent pas quand la carte se retourne.
        <p className="flex min-h-14 items-center text-discret">
          Clique sur la carte pour la retourner.
        </p>
      )}

      <div className="flex flex-wrap justify-center gap-3">
        <button type="button" onClick={avancer} className={BOUTON_PRINCIPAL}>
          {action.bouton}
        </button>
        {!derniere && (
          // Les premières cartes sont toujours des classiques : ce bouton amène droit à la
          // dernière, la plus intéressante, encore face cachée. Le joueur la retourne
          // lui-même : c'est le moment du suspense.
          <button
            type="button"
            onClick={() => {
              partirVers(cartes.length - 1, false)
            }}
            className={BOUTON_SECONDAIRE}
          >
            Dernière carte
          </button>
        )}
      </div>
    </section>
  )
}

// --- Le récapitulatif ----------------------------------------------------------------------

/** Arc de cercle du récapitulatif (à partir de sm), carte par carte : celle du milieu
 * droite et en haut, les autres de plus en plus penchées vers l'extérieur et basses.
 * Des classes écrites en entier (Tailwind ne voit pas les classes assemblées). Le booster
 * a toujours 5 cartes ; au-delà, une carte de trop resterait simplement droite.
 * Les descentes suivent un vrai cercle : celle du bord (12°) descend 4 fois plus que sa
 * voisine (6°), car 1 − cos(12°) ≈ 4 × (1 − cos(6°)). */
const ARC = [
  'sm:-rotate-12 sm:translate-y-12',
  'sm:-rotate-6 sm:translate-y-3',
  '',
  'sm:rotate-6 sm:translate-y-3',
  'sm:rotate-12 sm:translate-y-12',
]

/** « 3 Classiques · 1 Rare · 1 Épique » : les raretés obtenues, de la plus courante à
 * la plus rare, sans celles qui n'apparaissent pas. */
function CompteParRarete({ cartes }: { cartes: CarteOuverte[] }) {
  const comptes = ORDRE_RARETES.map((rarete) => ({
    rarete,
    nombre: cartes.filter((c) => c.rarity === rarete).length,
  })).filter(({ nombre }) => nombre > 0)
  return (
    <>
      {comptes.map(({ rarete, nombre }, i) => (
        <span key={rarete}>
          {i > 0 && <span className="text-discret"> · </span>}
          <span className={COULEUR_RARETE[rarete].texte}>
            {nombre}{' '}
            {nombre > 1 ? NOM_RARETE_PLURIEL[rarete] : NOM_RARETE[rarete]}
          </span>
        </span>
      ))}
    </>
  )
}

function Recapitulatif({
  ouverture,
  stock,
  onAutre,
}: {
  ouverture: ResultatOuverture
  stock: Stock | null | undefined
  onAutre: () => void
}) {
  const restants = stock?.stock ?? null
  const disponible = restants !== null && restants > 0
  const titre = useRef<HTMLHeadingElement>(null)
  // Le bouton cliqué pour arriver ici a disparu : le focus clavier irait se perdre en haut
  // de la page. On le pose sur le titre, d'où un lecteur d'écran lit la suite.
  useEffect(() => {
    titre.current?.focus()
  }, [])

  return (
    // aria-label : le titre visible change à chaque booster (les raretés obtenues) ; la
    // zone, elle, garde un nom fixe.
    <section
      aria-label="Récapitulatif du booster"
      className="flex w-full flex-col items-center gap-6"
    >
      <div className="flex flex-wrap items-center justify-center gap-3">
        {/* tabIndex -1 : le titre peut recevoir le focus par le code, sans entrer dans
            l'ordre de tabulation. outline-none : pas de cadre autour d'un titre. */}
        <h2
          ref={titre}
          tabIndex={-1}
          className="text-2xl font-bold outline-none"
        >
          Ton booster : <CompteParRarete cartes={ouverture.cartes} />
        </h2>
        {ouverture.typeBooster === 'golden' && <BadgeGolden />}
      </div>

      {/* Téléphone : cartes droites (un arc de 5 cartes y serait trop petit), 3 sur la
          1re ligne et 2 centrées sur la 2e. Pour ça, une grille de 6 colonnes où chaque
          carte en prend 2 (col-span-2) : 3 cartes remplissent une ligne, et la 4e démarre
          à la 2e colonne (col-start-2), ce qui centre la paire. Un booster a toujours
          5 cartes.
          À partir de sm (640 px) : les 5 sur une ligne (flex, la grille ne compte plus),
          en arc (classes ARC). items-start : chaque carte part du haut, l'arc ne dépend
          que des translations. pb-12 : la place des cartes du bord, descendues de 3rem
          par l'arc (une translation ne pousse pas ce qui suit). */}
      <ul className="grid w-full max-w-5xl grid-cols-6 gap-3 sm:flex sm:items-start sm:justify-center sm:gap-1 sm:pb-12 lg:gap-1.5">
        {ouverture.cartes.map((carte, i) => (
          // origin-bottom : chaque carte pivote autour du bas, comme dans une main.
          <li
            key={carte.position}
            className={`col-span-2 flex origin-bottom flex-col gap-2 sm:w-32 md:w-36 lg:w-44 ${i === 3 ? 'col-start-2' : ''} ${ARC[i] ?? ''}`}
          >
            <VisuelCarte
              carte={carte}
              golden={ouverture.typeBooster === 'golden'}
              tailleImage="h-auto w-full"
            />
            <NomCarte carte={carte} />
          </li>
        ))}
      </ul>

      <div className="flex flex-wrap justify-center gap-3">
        {/* aria-label : à l'écran, « Ouvrir un autre | 3 restants » ; lu à voix haute, une
            phrase complète. */}
        <button
          type="button"
          disabled={!disponible}
          onClick={onAutre}
          aria-label={
            restants === null
              ? 'Ouvrir un autre booster'
              : `Ouvrir un autre booster (${String(restants)} ${restants > 1 ? 'restants' : 'restant'})`
          }
          className={`${BOUTON_PRINCIPAL} flex items-center gap-3`}
        >
          <span className="text-lg">Ouvrir un autre</span>
          {restants !== null && (
            <>
              {/* Le séparateur « | » : un trait vertical, de la couleur du texte. */}
              <span
                aria-hidden="true"
                className="h-4 w-px bg-current opacity-40"
              />
              <span className="font-normal">
                {restants} {restants > 1 ? 'restants' : 'restant'}
              </span>
            </>
          )}
        </button>
        <Link to="/" className={BOUTON_SECONDAIRE}>
          Retour à l’accueil
        </Link>
      </div>
    </section>
  )
}

// --- Morceaux communs -----------------------------------------------------------------------

/** L'image de la carte dans son cadre, avec le badge « Nouvelle ! » et les effets. */
function VisuelCarte({
  carte,
  golden,
  tailleImage,
}: {
  carte: CarteOuverte
  golden: boolean
  /** Classes de taille de l'image, propres à chaque usage. */
  tailleImage: string
}) {
  const effets = [
    golden ? 'effet-golden' : '',
    carte.variant === 'unique' ? 'effet-unique' : '',
  ].join(' ')
  return (
    // relative : le badge (absolute) se place par rapport au cadre.
    <div
      data-testid="cadre-carte"
      // border-transparent : pas de contour visible autour d'une carte normale. La
      // bordure n'est là que pour les effets (golden, unique) qui la colorent.
      className={`relative rounded-xl border-2 border-transparent ${effets}`}
    >
      {/* alt="" : le nom est écrit juste en dessous. width/height : le format réel des
          images (800×1116), pour que le navigateur réserve la place avant le chargement. */}
      <img
        src={urlImage(carte.imageLarge)}
        alt=""
        width={800}
        height={1116}
        draggable={false}
        className={`rounded-lg bg-calme ${tailleImage}`}
      />
      {carte.nouvelle && (
        // En haut à droite, à cheval sur le bord (-top-2.5 -right-2.5 : décalé vers
        // l'extérieur) : le badge cache le moins possible de la carte. z-10 : il passe
        // devant la carte voisine dans l'arc du récapitulatif.
        <span className="absolute -top-2.5 -right-2.5 z-10 rounded-full bg-accent px-2.5 py-1 text-xs font-bold text-sur-accent shadow-md">
          Nouvelle !
        </span>
      )}
    </div>
  )
}

/** Le dos d'une carte (provisoire, comme le booster) : même cadre et même taille que la
 * grande carte face visible. Rien ne trahit la carte : ni badge, ni effet « unique ». Seul
 * le cadre doré d'un booster golden reste, car on sait déjà que le booster est golden. */
function DosCarte({ golden }: { golden: boolean }) {
  return (
    <div
      data-testid="dos-carte"
      className={`rounded-xl border-2 border-transparent ${golden ? 'effet-golden' : ''}`}
    >
      {/* aspect-800/1116 : le format des images, pour que le dos ait pile la taille de
          la face. */}
      <div
        className={`flex aspect-800/1116 ${HAUTEUR_GRANDE_CARTE} flex-col items-center justify-center rounded-lg bg-accent text-sur-accent`}
      >
        <span className="text-2xl leading-tight font-bold">
          ZEvent
          <br />
          Memory
        </span>
      </div>
    </div>
  )
}

/** Nom, rareté et numéro, plus la mention « Unique ». */
function NomCarte({
  carte,
  grand = false,
}: {
  carte: CarteOuverte
  grand?: boolean
}) {
  return (
    <div
      className={`flex min-w-0 flex-col items-center gap-0.5 text-center ${grand ? 'min-h-14 justify-center' : ''}`}
    >
      <p className={`font-bold break-words ${grand ? 'text-xl' : 'text-sm'}`}>
        {carte.name}
      </p>
      <p className={grand ? '' : 'text-sm'}>
        <span className={COULEUR_RARETE[carte.rarity].texte}>
          {NOM_RARETE[carte.rarity]}
        </span>{' '}
        <span className="text-discret">· n° {carte.number}</span>
        {carte.variant === 'unique' && (
          <span className="ml-1.5 rounded-full degrade-accent px-2 py-0.5 text-xs font-semibold text-sur-accent">
            Unique
          </span>
        )}
      </p>
    </div>
  )
}

function BadgeGolden() {
  return (
    <span className="rounded-full bg-or px-3 py-1 text-sm font-bold text-sur-accent">
      Booster golden !
    </span>
  )
}
