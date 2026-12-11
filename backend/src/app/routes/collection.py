"""Route de la collection du joueur connecté : GET /api/collection."""

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.models import Card, CardCopy, Rarity, User, Variant
from app.sessions import utilisateur_courant

router = APIRouter(prefix="/api/collection")


class CarteDeCollection(BaseModel):
    card_id: int
    number: str
    # Envoyé même pour une carte manquante : c'est le front qui affiche « ??? » (la règle
    # n'est pas protégée côté serveur).
    name: str
    rarity: Rarity
    image_thumb: str
    # 0 = carte manquante.
    exemplaires: int
    unique: bool
    # Date du PREMIER exemplaire obtenu (None pour une carte manquante), pour le tri
    # « Date d'obtention » : la dernière carte DÉCOUVERTE passe en tête. Le dernier
    # exemplaire ferait remonter une vieille carte à chaque doublon tiré.
    premiere_obtention: datetime | None


async def collection_du_joueur(db: AsyncSession, user_id: int) -> list[CarteDeCollection]:
    """Toutes les cartes du catalogue, dans l'ordre d'affichage, avec ce qu'en possède le joueur.

    Prend l'id du joueur (et pas le joueur connecté) : le Profil de l'étape 8 la réutilisera
    pour la collection d'un autre joueur.
    """
    resultat = await db.execute(
        select(
            Card,
            # count(colonne) ne compte pas les NULL : une carte sans exemplaire donne 0.
            func.count(CardCopy.id),
            # count(*) FILTER (WHERE …) > 0 plutôt que bool_or() : bool_or() renverrait NULL
            # pour une carte sans exemplaire, count() renvoie toujours un nombre.
            func.count(CardCopy.id).filter(CardCopy.variant == Variant.UNIQUE) > 0,
            # min() ignore les NULL : NULL seulement pour une carte sans exemplaire.
            func.min(CardCopy.obtained_at),
        )
        # Jointure EXTERNE : toutes les cartes restent, même sans exemplaire.
        .outerjoin(
            CardCopy,
            # Le filtre sur le propriétaire va dans le ON, pas dans un WHERE : un WHERE
            # s'appliquerait après la jointure et supprimerait les lignes sans exemplaire
            # (owner_id NULL), ce qui ferait disparaître les cartes manquantes.
            and_(CardCopy.card_id == Card.id, CardCopy.owner_id == user_id),
        )
        # Une ligne par carte, quel que soit son nombre d'exemplaires. Grouper sur la clé
        # primaire suffit à PostgreSQL pour accepter les autres colonnes de cards.
        .group_by(Card.id)
        # `number` est du texte (« 12 », « BO1 ») : on trie sur position.
        .order_by(Card.position)
    )
    return [
        CarteDeCollection(
            card_id=carte.id,
            number=carte.number,
            name=carte.name,
            rarity=carte.rarity,
            image_thumb=carte.image_thumb,
            exemplaires=exemplaires,
            unique=unique,
            premiere_obtention=premiere,
        )
        for carte, exemplaires, unique, premiere in resultat
    ]


@router.get("")
async def ma_collection(
    user: Annotated[User, Depends(utilisateur_courant)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> list[CarteDeCollection]:
    """La collection du joueur connecté : les 255 cartes, possédées ou non."""
    return await collection_du_joueur(db, user.id)
