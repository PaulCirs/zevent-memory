// Appels à l'API du backend. En dev, Vite relaie /api/* vers FastAPI (voir vite.config.ts).
// Le cookie de session est géré par le navigateur : il l'envoie tout seul à chaque requête
// vers le même site, et le JavaScript ne peut pas le lire (cookie HttpOnly).

export type Joueur = {
  username: string
  is_admin: boolean
}

/** Erreur renvoyée par l'API, avec un message lisible par le joueur. */
export class ErreurApi extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ErreurApi'
    this.status = status
  }
}

async function appeler(url: string, corps?: unknown): Promise<Response> {
  let reponse: Response
  try {
    reponse = await fetch(url, {
      method: corps === undefined ? 'GET' : 'POST',
      headers:
        corps === undefined ? {} : { 'Content-Type': 'application/json' },
      body: corps === undefined ? undefined : JSON.stringify(corps),
    })
  } catch {
    // fetch n'échoue (exception) que si le serveur n'a pas répondu du tout. Une réponse
    // 4xx ou 5xx, elle, arrive normalement : on la traite plus bas.
    throw new ErreurApi(0, 'Serveur injoignable, réessaie dans un instant.')
  }
  if (!reponse.ok) {
    throw new ErreurApi(reponse.status, await messageDErreur(reponse))
  }
  return reponse
}

async function messageDErreur(reponse: Response): Promise<string> {
  // FastAPI renvoie {"detail": "message"} pour nos erreurs (HTTPException), mais
  // {"detail": [liste d'erreurs]} quand la requête ne respecte pas le schéma (422).
  try {
    const json = (await reponse.json()) as { detail?: unknown }
    if (typeof json.detail === 'string') {
      return json.detail
    }
  } catch {
    // Corps vide ou pas du JSON : on se rabat sur le message générique.
  }
  if (reponse.status === 422) {
    return 'Les informations saisies ne sont pas valides.'
  }
  // 5xx : le serveur a planté (bug, base de données arrêtée…). Ce n'est pas la faute du
  // joueur, le message le dit.
  if (reponse.status >= 500) {
    return 'Le serveur a rencontré un problème, réessaie dans un instant.'
  }
  return 'Une erreur est survenue, réessaie dans un instant.'
}

/** Le joueur connecté, ou null si personne ne l'est (l'API répond 401). */
export async function moi(): Promise<Joueur | null> {
  try {
    const reponse = await appeler('/api/moi')
    return (await reponse.json()) as Joueur
  } catch (erreur) {
    if (erreur instanceof ErreurApi && erreur.status === 401) {
      return null
    }
    throw erreur
  }
}

export async function connexion(
  username: string,
  password: string,
): Promise<Joueur> {
  const reponse = await appeler('/api/connexion', { username, password })
  return (await reponse.json()) as Joueur
}

export async function inscription(
  username: string,
  password: string,
): Promise<Joueur> {
  const reponse = await appeler('/api/inscription', { username, password })
  return (await reponse.json()) as Joueur
}

export async function deconnexion(): Promise<void> {
  await appeler('/api/deconnexion', {})
}

/** Boosters du joueur. `prochaineRecharge` est sur l'horloge de CE navigateur. */
export type Stock = {
  stock: number
  /** Heure du prochain booster gagné, ou null si le stock est plein. */
  prochaineRecharge: Date | null
}

/** Le stock tel que l'API l'envoie (GET /api/boosters, POST /api/boosters/open). */
export type StockJson = {
  stock: number
  prochaine_recharge: string | null
}

/** Avance de l'horloge du serveur sur celle du navigateur, en ms (négatif s'il retarde).
 *
 * Le serveur date tout sur SA montre. Si celle du joueur avance de 2 minutes, un compte
 * à rebours finirait 2 minutes trop tôt. L'en-tête HTTP `Date` de la réponse donne
 * l'heure du serveur au moment où il a répondu : l'écart avec Date.now() est le décalage
 * entre les deux horloges (à la seconde près). Pour passer une heure du serveur sur
 * l'horloge du navigateur, on lui retire ce décalage.
 */
function decalageHorloge(dateServeur: string | null): number {
  const heureServeur = dateServeur === null ? NaN : Date.parse(dateServeur)
  // En-tête absent ou illisible : on suppose les horloges à l'heure.
  return Number.isNaN(heureServeur) ? 0 : heureServeur - Date.now()
}

/** Convertit le stock de l'API, en recalant l'heure sur l'horloge du navigateur. */
export function versStock(json: StockJson, dateServeur: string | null): Stock {
  const decalage = decalageHorloge(dateServeur)
  return {
    stock: json.stock,
    prochaineRecharge:
      json.prochaine_recharge === null
        ? null
        : new Date(Date.parse(json.prochaine_recharge) - decalage),
  }
}

export async function stockBoosters(): Promise<Stock> {
  const reponse = await appeler('/api/boosters')
  return versStock(
    (await reponse.json()) as StockJson,
    reponse.headers.get('Date'),
  )
}

export type Rarete = 'COMMON' | 'SPE' | 'RARE' | 'EPIC'
export type Variante = 'standard' | 'unique'

/** Une rare ou une épique tirée récemment par un joueur (liste de l'accueil). */
export type GrosseCarte = {
  cardId: number
  number: string
  name: string
  rarity: Rarete
  variant: Variante
  /** Chemin relatif (« thumb/12-xxx.webp ») : l'image est servie sous /images/. */
  imageThumb: string
  username: string
  /** Heure du tirage, sur l'horloge de CE navigateur. */
  obtenueLe: Date
}

/** Une grosse carte telle que l'API l'envoie (GET /api/cartes/dernieres). */
export type GrosseCarteJson = {
  card_id: number
  number: string
  name: string
  rarity: Rarete
  variant: Variante
  image_thumb: string
  username: string
  obtained_at: string
}

/** Convertit la liste de l'API, en recalant les heures sur l'horloge du navigateur :
 * sans cela, un tirage fait à l'instant pourrait s'afficher « dans 2 minutes ». */
export function versGrossesCartes(
  json: GrosseCarteJson[],
  dateServeur: string | null,
): GrosseCarte[] {
  const decalage = decalageHorloge(dateServeur)
  return json.map((carte) => ({
    cardId: carte.card_id,
    number: carte.number,
    name: carte.name,
    rarity: carte.rarity,
    variant: carte.variant,
    imageThumb: carte.image_thumb,
    username: carte.username,
    obtenueLe: new Date(Date.parse(carte.obtained_at) - decalage),
  }))
}

export async function dernieresGrossesCartes(): Promise<GrosseCarte[]> {
  const reponse = await appeler('/api/cartes/dernieres')
  return versGrossesCartes(
    (await reponse.json()) as GrosseCarteJson[],
    reponse.headers.get('Date'),
  )
}

/** Adresse d'une image de carte : la base stocke « thumb/xxx.webp », servi sous /images/
 * (par nginx en prod, par Vite en dev : voir vite.config.ts). */
export function urlImage(chemin: string): string {
  return `/images/${chemin}`
}

export type TypeBooster = 'normal' | 'golden'

/** Une des 5 cartes d'un booster qu'on vient d'ouvrir. */
export type CarteOuverte = {
  /** 1 à 5 : l'ordre de révélation. */
  position: number
  cardId: number
  number: string
  name: string
  rarity: Rarete
  variant: Variante
  /** Chemins relatifs (« large/12-xxx.webp »), servis sous /images/ (voir urlImage). */
  imageLarge: string
  imageThumb: string
  /** Le joueur ne possédait pas encore cette carte avant ce booster. */
  nouvelle: boolean
}

/** Résultat d'une ouverture : les cartes, et le stock qui reste. */
export type Ouverture = {
  typeBooster: TypeBooster
  cartes: CarteOuverte[]
  stock: Stock
}

/** Une ouverture telle que l'API l'envoie (POST /api/boosters/open). */
export type OuvertureJson = StockJson & {
  type_booster: TypeBooster
  cartes: {
    position: number
    card_id: number
    number: string
    name: string
    rarity: Rarete
    variant: Variante
    image_large: string
    image_thumb: string
    nouvelle: boolean
  }[]
}

/** Convertit la réponse de l'ouverture. Le stock restant est recalé comme dans versStock. */
export function versOuverture(
  json: OuvertureJson,
  dateServeur: string | null,
): Ouverture {
  return {
    typeBooster: json.type_booster,
    cartes: json.cartes.map((carte) => ({
      position: carte.position,
      cardId: carte.card_id,
      number: carte.number,
      name: carte.name,
      rarity: carte.rarity,
      variant: carte.variant,
      imageLarge: carte.image_large,
      imageThumb: carte.image_thumb,
      nouvelle: carte.nouvelle,
    })),
    stock: versStock(json, dateServeur),
  }
}

/** Ouvre un booster. Lève une ErreurApi 409 si le joueur n'en a plus.
 *
 * L'ouverture est définitive dès que le serveur a répondu : les cartes sont déjà dans la
 * collection, même si la page est fermée pendant l'animation.
 */
export async function ouvrirBooster(): Promise<Ouverture> {
  const reponse = await appeler('/api/boosters/open', {})
  return versOuverture(
    (await reponse.json()) as OuvertureJson,
    reponse.headers.get('Date'),
  )
}

/** Chances qu'a la 5e carte d'un booster normal d'être de chaque rareté. */
export type ChanceRarete = {
  rarity: Rarete
  /** Entre 0 et 1 (0,2 = 20 %). */
  chance: number
}

/** Le bloc « 5e carte » de l'accueil. */
export type Chances = {
  /** De la plus courante à la plus rare. */
  cinquiemeCarte: ChanceRarete[]
  /** Épiques que personne n'a encore tirées (leur exemplaire unique est à prendre). */
  epiquesNonTirees: number
  epiquesTotal: number
}

type ChancesJson = {
  cinquieme_carte: ChanceRarete[]
  epiques_non_tirees: number
  epiques_total: number
}

export async function chances(): Promise<Chances> {
  const reponse = await appeler('/api/cartes/chances')
  const json = (await reponse.json()) as ChancesJson
  return {
    cinquiemeCarte: json.cinquieme_carte,
    epiquesNonTirees: json.epiques_non_tirees,
    epiquesTotal: json.epiques_total,
  }
}

/** Une carte du catalogue, avec ce qu'en possède le joueur (page Collection). */
export type CarteDeCollection = {
  cardId: number
  number: string
  /** Envoyé même pour une carte manquante : c'est la page qui le cache (« ??? »). */
  name: string
  rarity: Rarete
  imageThumb: string
  /** 0 = carte manquante. */
  exemplaires: number
  /** Le joueur possède l'exemplaire unique au monde de cette carte. */
  unique: boolean
  /** Date du premier exemplaire obtenu, null si la carte manque. Sert seulement à trier :
   * pas besoin de la recaler sur l'horloge du navigateur (l'ordre ne change pas). */
  premiereObtention: Date | null
}

type CarteDeCollectionJson = {
  card_id: number
  number: string
  name: string
  rarity: Rarete
  image_thumb: string
  exemplaires: number
  unique: boolean
  premiere_obtention: string | null
}

/** Les cartes du catalogue, dans l'ordre d'affichage, possédées ou non. */
export async function maCollection(): Promise<CarteDeCollection[]> {
  const reponse = await appeler('/api/collection')
  const json = (await reponse.json()) as CarteDeCollectionJson[]
  return json.map((carte) => ({
    cardId: carte.card_id,
    number: carte.number,
    name: carte.name,
    rarity: carte.rarity,
    imageThumb: carte.image_thumb,
    exemplaires: carte.exemplaires,
    unique: carte.unique,
    premiereObtention:
      carte.premiere_obtention === null
        ? null
        : new Date(carte.premiere_obtention),
  }))
}
