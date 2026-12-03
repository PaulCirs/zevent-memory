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
