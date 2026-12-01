"""Routes de connexion : POST /api/inscription, POST /api/connexion, POST /api/deconnexion,
GET /api/moi.

Le cookie de session est :
- HttpOnly : le JavaScript de la page ne peut pas le lire, une faille XSS ne vole donc pas
  la session ;
- SameSite=Lax : le navigateur ne l'envoie pas sur un POST venant d'un autre site, ce qui
  protège du CSRF (un site piège qui ferait agir le joueur à son insu) ;
- Secure (hors dev) : il ne circule qu'en HTTPS, jamais en clair sur le réseau.
"""

import asyncio
from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter, Cookie, Depends, HTTPException, Response, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db import get_session
from app.models import User
from app.mots_de_passe import doit_rehacher, hacher, verifier
from app.sessions import NOM_COOKIE, creer_session, supprimer_session, utilisateur_courant

router = APIRouter(prefix="/api")

# Durée de vie du cookie dans le navigateur. Volontairement longue : c'est la base qui décide
# de l'expiration (30 jours sans visite, prolongée à chaque passage, voir sessions.py). Si le
# cookie suivait les 30 jours, le navigateur le jetterait au bout de 30 jours même pour un
# joueur venu chaque jour. Un cookie dont la session a expiré en base reçoit simplement un 401.
DUREE_COOKIE = timedelta(days=365)

# Hachage d'un mot de passe que personne n'a. Quand le pseudo n'existe pas, on vérifie quand
# même le mot de passe contre ce hachage : la réponse prend alors autant de temps (≈ 50 ms)
# que pour un vrai joueur. Sans ça, un attaquant pourrait deviner quels pseudos existent en
# mesurant le temps de réponse (attaque temporelle).
_HACHAGE_BIDON = hacher("mot de passe bidon pour égaliser le temps de réponse")


class Identifiants(BaseModel):
    # max_length : Argon2 hache n'importe quelle longueur, mais un mot de passe de plusieurs
    # Mo ferait travailler le serveur pour rien. Au-delà, FastAPI répond 422 sans hacher.
    username: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=1, max_length=256)


class NouveauCompte(BaseModel):
    """Règles de création d'un compte (le doc de conception, section Comptes)."""

    # Lettres ASCII seulement : avec les lettres Unicode, « аlice » (а cyrillique) et
    # « alice » seraient deux pseudos différents mais identiques à l'écran.
    username: str = Field(pattern=r"^[A-Za-z0-9_-]{3,20}$")
    # 12 caractères minimum, aucune règle de composition (majuscule, chiffre…) : c'est la
    # longueur qui rend un mot de passe difficile à deviner, les règles poussent surtout vers
    # « Motdepasse1! ». Les règles ne s'appliquent qu'ici, jamais à la connexion.
    password: str = Field(min_length=12, max_length=256)


class Moi(BaseModel):
    """Ce que le frontend sait du joueur connecté (jamais le hachage du mot de passe)."""

    # from_attributes : construit le schéma à partir d'un objet User (Moi.model_validate(user)).
    model_config = ConfigDict(from_attributes=True)

    username: str
    is_admin: bool


async def _ouvrir_session(
    db: AsyncSession, response: Response, user: User, jeton_actuel: str | None
) -> None:
    """Crée la session de `user`, commite, et pose le cookie dans la réponse."""
    # Le navigateur avait déjà une session (reconnexion, ou inscription d'un second compte
    # depuis le même navigateur) : l'ancienne ne sert plus.
    if jeton_actuel:
        await supprimer_session(db, jeton_actuel)
    jeton = await creer_session(db, user)
    await db.commit()

    response.set_cookie(
        NOM_COOKIE,
        jeton,
        max_age=int(DUREE_COOKIE.total_seconds()),
        httponly=True,
        samesite="lax",
        secure=get_settings().cookie_secure,
    )


@router.post("/inscription", status_code=status.HTTP_201_CREATED)
async def inscription(
    compte: NouveauCompte,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_session)],
    jeton_actuel: Annotated[str | None, Cookie(alias=NOM_COOKIE)] = None,
) -> Moi:
    """Crée un compte, puis connecte directement le joueur (pas de second formulaire)."""
    password_hash = await asyncio.to_thread(hacher, compte.password)
    user = User(username=compte.username, password_hash=password_hash)

    # On ne vérifie pas « le pseudo est-il libre ? » avant d'insérer : entre la vérification
    # et l'insertion, quelqu'un d'autre pourrait le prendre. C'est l'index unique sur
    # lower(username) qui tranche, et on traduit son refus en 409.
    # begin_nested() = un SAVEPOINT : si l'insertion échoue, seul ce point de sauvegarde est
    # annulé, et la session reste utilisable.
    try:
        async with db.begin_nested():
            db.add(user)
    except IntegrityError:
        raise HTTPException(status.HTTP_409_CONFLICT, detail="Ce pseudo est déjà pris") from None

    await _ouvrir_session(db, response, user, jeton_actuel)
    return Moi.model_validate(user)


@router.post("/connexion")
async def connexion(
    identifiants: Identifiants,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_session)],
    jeton_actuel: Annotated[str | None, Cookie(alias=NOM_COOKIE)] = None,
) -> Moi:
    """Vérifie pseudo et mot de passe, puis pose le cookie de session."""
    # Insensible à la casse : « Alice » peut se connecter en tapant « alice ». Même expression
    # que l'index uq_users_username_lower, que PostgreSQL peut donc utiliser.
    user = await db.scalar(
        select(User).where(func.lower(User.username) == func.lower(identifiants.username))
    )

    # asyncio.to_thread : Argon2 bloque le thread ≈ 50 ms. Exécuté dans un thread à part,
    # il laisse le serveur traiter les autres requêtes pendant ce temps.
    hachage = user.password_hash if user is not None else _HACHAGE_BIDON
    mot_de_passe_ok = await asyncio.to_thread(verifier, hachage, identifiants.password)
    if user is None or not mot_de_passe_ok:
        # Même message pour un pseudo inconnu et un mauvais mot de passe : ne pas révéler
        # lequel des deux est faux.
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Pseudo ou mot de passe incorrect")

    # Seul moment où on a le mot de passe en clair : si les réglages d'Argon2 ont été durcis
    # depuis son hachage, on en profite pour le rehacher.
    if doit_rehacher(user.password_hash):
        user.password_hash = await asyncio.to_thread(hacher, identifiants.password)

    await _ouvrir_session(db, response, user, jeton_actuel)
    return Moi.model_validate(user)


@router.post("/deconnexion", status_code=status.HTTP_204_NO_CONTENT)
async def deconnexion(
    response: Response,
    db: Annotated[AsyncSession, Depends(get_session)],
    jeton: Annotated[str | None, Cookie(alias=NOM_COOKIE)] = None,
) -> None:
    """Supprime la session et le cookie. Répond 204 même sans session : le résultat voulu
    (« je ne suis plus connecté ») est atteint dans tous les cas."""
    if jeton:
        await supprimer_session(db, jeton)
        await db.commit()
    # Mêmes attributs qu'à la création, sinon certains navigateurs ignorent la suppression.
    response.delete_cookie(
        NOM_COOKIE, httponly=True, samesite="lax", secure=get_settings().cookie_secure
    )


@router.get("/moi")
async def moi(user: Annotated[User, Depends(utilisateur_courant)]) -> Moi:
    """Le joueur connecté. Le frontend l'appelle au chargement pour savoir s'il est connecté
    (401 sinon)."""
    return Moi.model_validate(user)
