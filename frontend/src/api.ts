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

/** Convertit le stock de l'API, en recalant l'heure sur l'horloge du navigateur.
 *
 * Le serveur donne l'heure du prochain booster sur SA montre. Si celle du joueur avance
 * de 2 minutes, le compte à rebours finirait 2 minutes trop tôt. L'en-tête HTTP `Date`
 * de la réponse donne l'heure du serveur au moment où il a répondu : l'écart avec
 * Date.now() est le décalage entre les deux horloges (à la seconde près).
 */
export function versStock(json: StockJson, dateServeur: string | null): Stock {
  const heureServeur = dateServeur === null ? NaN : Date.parse(dateServeur)
  // En-tête absent ou illisible : on suppose les horloges à l'heure.
  const decalage = Number.isNaN(heureServeur) ? 0 : heureServeur - Date.now()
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
