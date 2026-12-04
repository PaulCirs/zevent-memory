"""Routes des boosters : GET /api/boosters (stock). L'ouverture viendra ici aussi (5.3)."""

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.models import User
from app.regles import Stock, prochaine_recharge, recharger
from app.sessions import utilisateur_courant

router = APIRouter(prefix="/api/boosters")


class StockBoosters(BaseModel):
    stock: int
    # None quand le stock est plein (aucune recharge en attente). Le frontend en tire le
    # compte à rebours « prochain booster dans 23 min ».
    prochaine_recharge: datetime | None


@router.get("")
async def stock_boosters(
    user: Annotated[User, Depends(utilisateur_courant)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> StockBoosters:
    """Boosters disponibles du joueur connecté, recharges comprises.

    Ne modifie rien en base : le stock à jour est recalculé à chaque appel. Seule une
    ouverture enregistre le nouveau stock.
    """
    # L'horloge de PostgreSQL, comme partout ailleurs (sessions, booster_stock_at) : on ne
    # compare jamais deux horloges différentes.
    # Annotation explicite : SQLAlchemy ne connaît pas le type que renvoie func.now().
    maintenant: datetime | None = await db.scalar(select(func.now()))
    assert maintenant is not None
    stock = recharger(Stock(user.booster_stock, user.booster_stock_at), maintenant)
    return StockBoosters(stock=stock.nombre, prochaine_recharge=prochaine_recharge(stock))
