"""Recherche d'un joueur par son pseudo, partagée par la connexion, l'admin et creer_admin."""

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import User


async def trouver_joueur(db: AsyncSession, pseudo: str) -> User | None:
    """Le joueur dont le pseudo est `pseudo`, sans tenir compte des majuscules, ou None."""
    # Même expression que l'index uq_users_username_lower : PostgreSQL peut donc s'en servir
    # au lieu de parcourir toute la table. « alice » trouve « Alice ».
    return await db.scalar(select(User).where(func.lower(User.username) == func.lower(pseudo)))
