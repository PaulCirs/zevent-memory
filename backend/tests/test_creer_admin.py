"""Tests de la commande qui donne les droits d'admin (app.creer_admin)."""

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.creer_admin import promouvoir_admin
from app.models import User

pytestmark = pytest.mark.anyio


@pytest.fixture
async def alice(session: AsyncSession) -> User:
    user = User(username="Alice", password_hash="hachage")
    session.add(user)
    await session.flush()
    return user


async def test_le_joueur_devient_admin(session: AsyncSession, alice: User) -> None:
    message = await promouvoir_admin(session, "Alice")

    assert alice.is_admin
    assert message == "Alice est maintenant admin."


async def test_le_pseudo_est_cherche_sans_tenir_compte_de_la_casse(
    session: AsyncSession, alice: User
) -> None:
    await promouvoir_admin(session, "ALICE")

    assert alice.is_admin


async def test_un_admin_reste_admin(session: AsyncSession, alice: User) -> None:
    alice.is_admin = True

    message = await promouvoir_admin(session, "Alice")

    assert alice.is_admin
    assert message == "Alice est déjà admin, rien à faire."


async def test_un_pseudo_inconnu_leve_une_erreur(session: AsyncSession) -> None:
    with pytest.raises(LookupError, match="Personne"):
        await promouvoir_admin(session, "Personne")
