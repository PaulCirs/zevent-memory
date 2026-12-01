"""Sessions de connexion : créer, retrouver, supprimer, et la dépendance `utilisateur_courant`.

Principe : à la connexion, on tire au hasard un jeton secret, envoyé au navigateur dans un
cookie. À chaque requête, le navigateur renvoie ce cookie et on retrouve le joueur grâce à la
table `sessions`. Se déconnecter = supprimer la ligne : la session est révoquée immédiatement
(ce qu'un JWT, valable jusqu'à son expiration, ne permet pas simplement).

En base, on ne stocke que le SHA-256 du jeton : quelqu'un qui lit la base (sauvegarde volée,
fuite) ne peut pas s'en servir pour se faire passer pour un joueur.

Pourquoi SHA-256 et pas Argon2 comme pour les mots de passe : un mot de passe se devine
(« azerty123 »), il faut donc un hachage lent pour freiner les essais. Le jeton, lui, fait
256 bits tirés au hasard : impossible à deviner, un hachage rapide suffit. Et on le hache à
chaque requête, Argon2 (≈ 50 ms) ralentirait tout le site.

Expiration glissante : une session expire après 30 jours SANS visite. Quand il lui reste moins
de 15 jours, une visite la repousse à 30 jours. On n'écrit donc en base qu'au plus une fois
tous les 15 jours par joueur, au lieu d'une fois par requête.

Les heures sont celles de PostgreSQL (`now()`), jamais celles de Python : une seule horloge de
référence, même si le serveur de l'API et celui de la base ne sont pas à la même heure.
"""

import hashlib
import secrets
from datetime import timedelta
from typing import Annotated

from fastapi import Cookie, Depends, HTTPException, status
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.models import User, UserSession

NOM_COOKIE = "session"
DUREE_SESSION = timedelta(days=30)
# En dessous de ce reste, une visite repousse l'expiration à DUREE_SESSION.
SEUIL_PROLONGATION = timedelta(days=15)


def _hacher_jeton(jeton: str) -> str:
    return hashlib.sha256(jeton.encode()).hexdigest()


async def creer_session(db: AsyncSession, user: User) -> str:
    """Crée une session pour `user` et renvoie le jeton EN CLAIR, à mettre dans le cookie.

    C'est le seul moment où le jeton existe en clair côté serveur : il n'est jamais stocké.
    Ne commite pas : c'est à l'appelant (la route) de valider la transaction.
    """
    # Ménage au passage : les sessions expirées de ce joueur ne servent plus à rien.
    # Pas besoin de tâche planifiée pour nettoyer la table.
    await db.execute(
        delete(UserSession).where(
            UserSession.user_id == user.id, UserSession.expires_at <= func.now()
        )
    )

    # token_urlsafe(32) : 32 octets aléatoires (256 bits) d'une source cryptographique,
    # encodés en 43 caractères utilisables dans un cookie. Le module `random`, lui,
    # est prévisible : à ne jamais utiliser pour un secret.
    jeton = secrets.token_urlsafe(32)
    db.add(
        UserSession(
            token_hash=_hacher_jeton(jeton),
            user_id=user.id,
            expires_at=func.now() + DUREE_SESSION,
        )
    )
    await db.flush()
    return jeton


async def utilisateur_du_jeton(db: AsyncSession, jeton: str) -> User | None:
    """Renvoie le joueur à qui appartient `jeton`, ou None si le jeton est inconnu ou expiré.

    Prolonge la session si besoin (expiration glissante). Ne commite pas.
    """
    # On récupère aussi now() de PostgreSQL dans la même requête, pour décider de la
    # prolongation avec l'horloge de la base.
    ligne = (
        await db.execute(
            select(UserSession, User, func.now())
            .join(User, UserSession.user_id == User.id)
            .where(
                UserSession.token_hash == _hacher_jeton(jeton),
                UserSession.expires_at > func.now(),
            )
        )
    ).one_or_none()
    if ligne is None:
        return None

    user_session, user, maintenant = ligne
    if user_session.expires_at - maintenant < SEUIL_PROLONGATION:
        await db.execute(
            update(UserSession)
            .where(UserSession.id == user_session.id)
            .values(expires_at=func.now() + DUREE_SESSION)
        )
    return user


async def supprimer_session(db: AsyncSession, jeton: str) -> None:
    """Supprime la session de `jeton` (déconnexion). Sans effet si elle n'existe pas.

    Ne commite pas.
    """
    await db.execute(delete(UserSession).where(UserSession.token_hash == _hacher_jeton(jeton)))


async def supprimer_sessions_du_joueur(db: AsyncSession, user: User) -> None:
    """Supprime TOUTES les sessions de `user` : il est déconnecté de tous ses appareils.

    Ne commite pas.
    """
    await db.execute(delete(UserSession).where(UserSession.user_id == user.id))


async def utilisateur_courant(
    db: Annotated[AsyncSession, Depends(get_session)],
    jeton: Annotated[str | None, Cookie(alias=NOM_COOKIE)] = None,
) -> User:
    """Dépendance FastAPI : le joueur connecté, d'après le cookie de session.

    Usage dans une route : `user: Annotated[User, Depends(utilisateur_courant)]`.
    Répond 401 (non authentifié) si le cookie manque, est inconnu ou a expiré.
    """
    user = await utilisateur_du_jeton(db, jeton) if jeton else None
    if user is None:
        # Même réponse dans tous les cas : on ne dit pas à un attaquant si un jeton a existé.
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Non connecté")
    # Valide une éventuelle prolongation de la session. expire_on_commit=False (voir db.py) :
    # `user` reste lisible après le commit.
    await db.commit()
    return user


async def admin_courant(user: Annotated[User, Depends(utilisateur_courant)]) -> User:
    """Dépendance FastAPI : le joueur connecté, à condition qu'il soit admin.

    S'appuie sur `utilisateur_courant` : pas connecté → 401 (« qui es-tu ? »). Connecté mais
    pas admin → 403 (« je sais qui tu es, mais c'est interdit »).
    """
    if not user.is_admin:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Réservé à l'admin")
    return user
