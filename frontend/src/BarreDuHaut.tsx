import { useEffect, useRef, useState } from 'react'
import { Link, NavLink } from 'react-router'
import { deconnexion, ErreurApi, type Stock } from './api'
import { formaterDuree, useMaintenant } from './temps'

type Props = {
  stock: Stock | null | undefined
  onDeconnecte: () => void
}

/** Onglets du menu. Un onglet n'apparaît que quand sa page existe. */
const ONGLETS = [
  { adresse: '/', nom: 'Accueil' },
  { adresse: '/collection', nom: 'Collection' },
]

export default function BarreDuHaut({ stock, onDeconnecte }: Props) {
  // Sur téléphone, le menu est replié derrière un bouton « Menu ».
  const [menuOuvert, setMenuOuvert] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)

  async function seDeconnecter() {
    setErreur(null)
    try {
      await deconnexion()
      // Plus de joueur : App renvoie d'elle-même vers /connexion.
      onDeconnecte()
    } catch (e) {
      setErreur(e instanceof ErreurApi ? e.message : 'Erreur inattendue.')
    }
  }

  return (
    // relative + after: : un liseré en dégradé (transparent → vert → transparent) dessiné
    // sous la barre, à la place d'une bordure unie. after: = le pseudo-élément ::after.
    // bg-surface/80 + backdrop-blur : la barre laisse deviner, floutées, les lueurs du fond.
    <header className="relative bg-surface/80 backdrop-blur after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-linear-to-r after:from-transparent after:via-accent/60 after:to-transparent">
      {/* max-w-page + mx-auto : contenu centré, aligné sur celui des pages (index.css).
          flex-wrap : sur un écran étroit, ce qui ne tient pas passe à la ligne. */}
      <div className="mx-auto flex max-w-page flex-wrap items-center gap-x-3 gap-y-3 px-4 py-3 md:px-8">
        <Link to="/" className="text-lg font-bold no-underline">
          ZEvent <span className="text-accent">Memory</span>
        </Link>

        {/* ml-auto : pousse le compteur, et tout ce qui le suit, vers la droite. */}
        <div className="ml-auto">
          <CompteurBoosters stock={stock} />
        </div>

        {/* md:hidden : visible seulement sous 768 px de large (téléphone). */}
        <button
          type="button"
          className="rounded-full border border-trait px-4 py-2 hover:bg-calme md:hidden"
          aria-expanded={menuOuvert}
          aria-controls="menu-principal"
          onClick={() => {
            setMenuOuvert(!menuOuvert)
          }}
        >
          Menu
        </button>

        {/* Téléphone : caché, ou en colonne sur toute la largeur quand on l'ouvre.
            order-last : passe sous le bouton « Menu », sur sa propre ligne.
            À partir de md (768 px) : toujours visible, en ligne, à sa place normale. */}
        <nav
          id="menu-principal"
          aria-label="Navigation principale"
          className={`${menuOuvert ? 'flex' : 'hidden'} order-last w-full flex-col gap-1 md:order-none md:flex md:w-auto md:flex-row md:items-center`}
        >
          {ONGLETS.map((onglet) => (
            // NavLink sait si son adresse est celle de la page en cours : il pose alors
            // aria-current="page" (annoncé par les lecteurs d'écran) et isActive.
            // end pour « / » seulement : il n'est actif que sur / exactement (toutes les
            // adresses commencent par /). « Collection », lui, reste actif sur le détail
            // d'une carte (/collection/12).
            <NavLink
              key={onglet.adresse}
              to={onglet.adresse}
              end={onglet.adresse === '/'}
              onClick={() => {
                setMenuOuvert(false)
              }}
              className={({ isActive }) =>
                `rounded-full px-4 py-2 no-underline hover:bg-calme ${isActive ? 'bg-calme font-semibold text-clair' : ''}`
              }
            >
              {onglet.nom}
            </NavLink>
          ))}

          {/* Dernier élément du menu : sur téléphone, il se replie avec lui au lieu de
              prendre de la place dans la barre (il la faisait passer sur deux lignes).
              Sur ordinateur, le menu est en ligne : le bouton reste tout à droite.
              Téléphone : icône + texte, comme un onglet. Ordinateur : icône seule ;
              md:sr-only cache le texte à l'écran, mais un lecteur d'écran le lit encore
              (c'est le nom du bouton). title l'affiche en bulle au survol de la souris. */}
          <button
            type="button"
            title="Se déconnecter"
            className="flex items-center gap-2 rounded-full px-4 py-2 text-discret hover:bg-calme hover:text-clair md:ml-2 md:p-2.5"
            onClick={() => void seDeconnecter()}
          >
            <IconeDeconnexion />
            <span className="md:sr-only">Se déconnecter</span>
          </button>
        </nav>

        {erreur !== null && (
          <p role="alert" className="order-last w-full text-sm text-erreur">
            {erreur}
          </p>
        )}
      </div>
    </header>
  )
}

/** Le nombre de boosters, suivi de l'icône. Un clic affiche dessous le temps avant le
 * prochain booster. */
function CompteurBoosters({ stock }: { stock: Stock | null | undefined }) {
  const [ouvert, setOuvert] = useState(false)
  // useRef : une référence vers l'élément du DOM, pour savoir si un clic tombe dedans.
  const zone = useRef<HTMLDivElement>(null)

  // Popup ouverte : un clic ailleurs ou la touche Échap la referme. Les écouteurs ne sont
  // posés que pendant qu'elle est ouverte, et retirés au nettoyage.
  useEffect(() => {
    if (!ouvert) {
      return
    }
    function clicAilleurs(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !zone.current?.contains(event.target)
      ) {
        setOuvert(false)
      }
    }
    function touche(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOuvert(false)
      }
    }
    document.addEventListener('pointerdown', clicAilleurs)
    document.addEventListener('keydown', touche)
    return () => {
      document.removeEventListener('pointerdown', clicAilleurs)
      document.removeEventListener('keydown', touche)
    }
  }, [ouvert])

  if (stock === undefined) {
    // Premier chargement : rien plutôt qu'un message, il ne dure qu'un instant.
    return null
  }
  if (stock === null) {
    return <p className="text-sm text-discret">Boosters indisponibles</p>
  }

  return (
    // relative : la popup (absolute) se place par rapport à cette zone, pas à la page.
    <div ref={zone} className="relative">
      {/* aria-label : à l'écran on ne voit que « 12 » et l'icône ; un lecteur d'écran,
          lui, annonce « 12 boosters » (l'aria-label remplace le contenu du bouton). */}
      <button
        type="button"
        aria-label={`${String(stock.stock)} ${stock.stock > 1 ? 'boosters' : 'booster'}`}
        aria-expanded={ouvert}
        aria-controls="popup-recharge"
        className="flex items-center gap-1.5 rounded-full px-3 py-2 font-bold tabular-nums hover:bg-calme"
        onClick={() => {
          setOuvert(!ouvert)
        }}
      >
        {stock.stock}
        <IconeBooster />
      </button>

      {ouvert && (
        // top-full : juste sous le bouton ; right-0 : alignée sur son bord droit, pour ne
        // pas déborder de l'écran (le compteur est à droite de la barre).
        // key : un nouveau stock remonte la popup, et donc son horloge. Sinon l'horloge,
        // relevée AVANT l'arrivée du stock, aurait jusqu'à une seconde de retard sur lui
        // (le compte à rebours afficherait 23:42 au lieu de 23:41).
        <PopupRecharge
          key={stock.prochaineRecharge?.getTime() ?? 'plein'}
          prochaineRecharge={stock.prochaineRecharge}
        />
      )}
    </div>
  )
}

function PopupRecharge({
  prochaineRecharge,
}: {
  prochaineRecharge: Date | null
}) {
  // Réaffiche la popup chaque seconde, pour faire avancer le compte à rebours. Popup
  // fermée = composant absent = aucun minuteur qui tourne.
  const maintenant = useMaintenant()
  return (
    <p
      id="popup-recharge"
      className="absolute top-full right-0 z-10 mt-2 rounded-2xl border border-trait bg-linear-to-b from-calme to-surface px-4 py-2.5 text-sm whitespace-nowrap shadow-lg shadow-emeraude/10"
    >
      {prochaineRecharge === null ? (
        'Stock plein'
      ) : (
        <>
          Prochain booster dans{' '}
          <strong className="text-accent tabular-nums">
            {formaterDuree(prochaineRecharge.getTime() - maintenant)}
          </strong>
        </>
      )}
    </p>
  )
}

// Icônes décoratives : aria-hidden, le texte ou l'aria-label du bouton suffit.
// stroke="currentColor" : le trait prend la couleur du texte autour (survol compris).

/** Un sachet de cartes, soudé en haut et en bas. Provisoire, comme le visuel du booster. */
function IconeBooster() {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="text-clair"
    >
      <rect x="5" y="2" width="14" height="20" rx="2" />
      <path d="M5 6h14M5 18h14" />
    </svg>
  )
}

/** L'icône classique : une porte ouverte et une flèche qui en sort. */
function IconeDeconnexion() {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="m16 17 5-5-5-5M21 12H9" />
    </svg>
  )
}
