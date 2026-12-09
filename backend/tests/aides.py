"""Fonctions d'aide partagées par les tests des routes (les fixtures, elles, sont dans conftest.py).

Importées par `from aides import …` : pytest ajoute le dossier tests/ au chemin d'import, car il
n'a pas de __init__.py.
"""

from datetime import datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import BoosterOpening, BoosterType, Card, CardCopy, User, Variant


async def maintenant(session: AsyncSession) -> datetime:
    # now() = début de la transaction du test, que la route partage.
    valeur: datetime | None = await session.scalar(select(func.now()))
    assert valeur is not None
    return valeur


async def tirer(
    session: AsyncSession,
    joueur: User,
    cartes: list[Card | tuple[Card, Variant]],
    il_y_a: timedelta,
) -> BoosterOpening:
    """Enregistre un booster de `joueur` ouvert il y a `il_y_a`, sans passer par la route.

    Les cartes prennent les positions 1, 2, 3… dans l'ordre donné. Une carte seule est
    standard ; (carte, Variant.UNIQUE) donne un exemplaire unique.
    """
    quand = await maintenant(session) - il_y_a
    ouverture = BoosterOpening(user_id=joueur.id, booster_type=BoosterType.NORMAL, opened_at=quand)
    session.add(ouverture)
    await session.flush()  # pour connaître ouverture.id
    for position, element in enumerate(cartes, start=1):
        carte, variante = element if isinstance(element, tuple) else (element, Variant.STANDARD)
        session.add(
            CardCopy(
                card_id=carte.id,
                owner_id=joueur.id,
                opening_id=ouverture.id,
                position=position,
                variant=variante,
                obtained_at=quand,
            )
        )
    await session.flush()
    return ouverture
