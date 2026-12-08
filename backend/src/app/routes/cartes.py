"""Routes des cartes : GET /api/cartes/dernieres (dernières grosses cartes de l'accueil)."""

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.models import Card, CardCopy, Rarity, User, Variant
from app.sessions import utilisateur_courant

router = APIRouter(prefix="/api/cartes")

# Raretés affichées dans « Dernières grosses cartes » (choix du doc de conception). Les SPE
# sont plus difficiles à tirer que les rares, mais restent exclues : choix validé le
# 2026-12-08.
RARETES_GROSSES_CARTES = (Rarity.RARE, Rarity.EPIC)
# Nombre de tirages renvoyés.
NOMBRE_DERNIERES = 10


class GrosseCarte(BaseModel):
    card_id: int
    number: str
    name: str
    rarity: Rarity
    # Exemplaire unique au monde : l'accueil le met en avant.
    variant: Variant
    image_thumb: str
    # Pseudo du joueur qui l'a tirée, avec la casse choisie à l'inscription.
    username: str
    obtained_at: datetime


@router.get("/dernieres")
async def dernieres_grosses_cartes(
    # Seulement pour exiger un joueur connecté (401 sinon) : la liste est la même pour tous.
    _user: Annotated[User, Depends(utilisateur_courant)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> list[GrosseCarte]:
    """Les dernières rares et épiques tirées par tous les joueurs, la plus récente d'abord."""
    resultat = await db.execute(
        select(CardCopy, Card, User.username)
        .join(Card, CardCopy.card_id == Card.id)
        .join(User, CardCopy.owner_id == User.id)
        .where(Card.rarity.in_(RARETES_GROSSES_CARTES))
        # obtained_at = now() de la transaction d'ouverture : les 5 cartes d'un booster ont la
        # MÊME date. opening_id puis position départagent les égalités : l'ordre est toujours
        # le même, et dans un booster la dernière carte révélée passe en premier.
        # Index ix_card_copies_obtained_at_opening_id_position (models.py).
        .order_by(CardCopy.obtained_at.desc(), CardCopy.opening_id.desc(), CardCopy.position.desc())
        .limit(NOMBRE_DERNIERES)
    )
    return [
        GrosseCarte(
            card_id=carte.id,
            number=carte.number,
            name=carte.name,
            rarity=carte.rarity,
            variant=exemplaire.variant,
            image_thumb=carte.image_thumb,
            username=pseudo,
            obtained_at=exemplaire.obtained_at,
        )
        # Chaque ligne (Row) se décompose comme un tuple, typé d'après le select().
        for exemplaire, carte, pseudo in resultat
    ]
