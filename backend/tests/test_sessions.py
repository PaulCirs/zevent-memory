"""Tests des sessions de connexion (app.sessions)."""

from collections.abc import AsyncIterator
from datetime import datetime, timedelta
from typing import Annotated

import pytest
from fastapi import Depends, FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.models import User, UserSession
from app.sessions import (
    DUREE_SESSION,
    NOM_COOKIE,
    creer_session,
    supprimer_session,
    utilisateur_courant,
    utilisateur_du_jeton,
)

pytestmark = pytest.mark.anyio


async def _creer_joueur(session: AsyncSession, nom: str = "alice") -> User:
    user = User(username=nom, password_hash="pas-utilise-ici")
    session.add(user)
    await session.flush()
    return user


async def _maintenant(session: AsyncSession) -> datetime:
    # now() de PostgreSQL : heure de DÉBUT de la transaction. Chaque test tourne dans une seule
    # transaction, donc cette valeur ne bouge pas pendant le test : comparaisons exactes.
    maintenant: datetime | None = await session.scalar(select(func.now()))
    assert maintenant is not None
    return maintenant


async def _fixer_expiration(session: AsyncSession, user: User, delai: timedelta) -> None:
    """Place l'expiration de toutes les sessions de `user` à now() + delai."""
    await session.execute(
        update(UserSession)
        .where(UserSession.user_id == user.id)
        .values(expires_at=func.now() + delai)
    )


async def _expiration_unique(session: AsyncSession, user: User) -> datetime:
    expiration = await session.scalar(
        select(UserSession.expires_at).where(UserSession.user_id == user.id)
    )
    assert expiration is not None
    return expiration


# --- Créer, retrouver, supprimer ----------------------------------------------------------


async def test_un_jeton_cree_retrouve_son_joueur(session: AsyncSession) -> None:
    alice = await _creer_joueur(session)

    jeton = await creer_session(session, alice)

    assert await utilisateur_du_jeton(session, jeton) is alice


async def test_la_session_expire_dans_30_jours(session: AsyncSession) -> None:
    alice = await _creer_joueur(session)

    await creer_session(session, alice)

    assert await _expiration_unique(session, alice) == await _maintenant(session) + DUREE_SESSION


async def test_le_jeton_n_est_pas_stocke_en_clair(session: AsyncSession) -> None:
    alice = await _creer_joueur(session)

    jeton = await creer_session(session, alice)

    token_hash = await session.scalar(select(UserSession.token_hash))
    assert token_hash is not None
    assert jeton not in token_hash
    assert len(token_hash) == 64  # SHA-256 en hexadécimal


async def test_deux_sessions_ont_des_jetons_differents(session: AsyncSession) -> None:
    alice = await _creer_joueur(session)

    assert await creer_session(session, alice) != await creer_session(session, alice)


async def test_un_jeton_inconnu_ne_retrouve_personne(session: AsyncSession) -> None:
    alice = await _creer_joueur(session)
    await creer_session(session, alice)

    assert await utilisateur_du_jeton(session, "jeton-invente") is None


async def test_une_session_supprimee_ne_retrouve_plus_personne(session: AsyncSession) -> None:
    alice = await _creer_joueur(session)
    jeton = await creer_session(session, alice)

    await supprimer_session(session, jeton)

    assert await utilisateur_du_jeton(session, jeton) is None


async def test_supprimer_une_session_ne_touche_pas_les_autres(session: AsyncSession) -> None:
    alice = await _creer_joueur(session)
    telephone = await creer_session(session, alice)
    ordinateur = await creer_session(session, alice)

    await supprimer_session(session, telephone)

    assert await utilisateur_du_jeton(session, ordinateur) is alice


# --- Expiration -----------------------------------------------------------------------------


async def test_une_session_expiree_ne_retrouve_personne(session: AsyncSession) -> None:
    alice = await _creer_joueur(session)
    jeton = await creer_session(session, alice)
    await _fixer_expiration(session, alice, -timedelta(seconds=1))

    assert await utilisateur_du_jeton(session, jeton) is None


async def test_une_visite_prolonge_une_session_proche_de_l_expiration(
    session: AsyncSession,
) -> None:
    alice = await _creer_joueur(session)
    jeton = await creer_session(session, alice)
    await _fixer_expiration(session, alice, timedelta(days=14))

    await utilisateur_du_jeton(session, jeton)

    assert await _expiration_unique(session, alice) == await _maintenant(session) + DUREE_SESSION


async def test_une_visite_ne_prolonge_pas_une_session_encore_longue(
    session: AsyncSession,
) -> None:
    # Au-dessus du seuil (15 jours), pas d'écriture en base.
    alice = await _creer_joueur(session)
    jeton = await creer_session(session, alice)
    await _fixer_expiration(session, alice, timedelta(days=16))

    await utilisateur_du_jeton(session, jeton)

    assert await _expiration_unique(session, alice) == await _maintenant(session) + timedelta(
        days=16
    )


async def test_creer_une_session_supprime_les_sessions_expirees_du_joueur(
    session: AsyncSession,
) -> None:
    alice = await _creer_joueur(session, "alice")
    bob = await _creer_joueur(session, "bob")
    await creer_session(session, alice)
    await creer_session(session, bob)
    await _fixer_expiration(session, alice, -timedelta(seconds=1))
    await _fixer_expiration(session, bob, -timedelta(seconds=1))

    await creer_session(session, alice)

    restantes = (await session.scalars(select(UserSession.user_id))).all()
    # Alice : l'ancienne session expirée est supprimée, il reste la nouvelle.
    # Bob : sa session expirée n'est pas touchée (le ménage ne concerne que le joueur connecté).
    assert sorted(restantes) == sorted([alice.id, bob.id])


# --- Dépendance utilisateur_courant ---------------------------------------------------------

# Petite appli de test : la vraie route GET /api/moi n'arrive qu'en 3.3.
app_de_test = FastAPI()


@app_de_test.get("/qui")
async def qui(user: Annotated[User, Depends(utilisateur_courant)]) -> dict[str, str]:
    return {"username": user.username}


@pytest.fixture
async def client_de_test(session: AsyncSession) -> AsyncIterator[AsyncClient]:
    async def session_du_test() -> AsyncIterator[AsyncSession]:
        yield session

    app_de_test.dependency_overrides[get_session] = session_du_test
    transport = ASGITransport(app=app_de_test)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        yield client
    app_de_test.dependency_overrides.clear()


async def test_sans_cookie_la_reponse_est_401(client_de_test: AsyncClient) -> None:
    reponse = await client_de_test.get("/qui")

    assert reponse.status_code == 401


async def test_avec_un_mauvais_cookie_la_reponse_est_401(client_de_test: AsyncClient) -> None:
    client_de_test.cookies.set(NOM_COOKIE, "jeton-invente")

    reponse = await client_de_test.get("/qui")

    assert reponse.status_code == 401


async def test_avec_le_bon_cookie_la_route_recoit_le_joueur(
    client_de_test: AsyncClient, session: AsyncSession
) -> None:
    alice = await _creer_joueur(session)
    client_de_test.cookies.set(NOM_COOKIE, await creer_session(session, alice))

    reponse = await client_de_test.get("/qui")

    assert reponse.status_code == 200
    assert reponse.json() == {"username": "alice"}


async def test_avec_un_cookie_expire_la_reponse_est_401(
    client_de_test: AsyncClient, session: AsyncSession
) -> None:
    alice = await _creer_joueur(session)
    client_de_test.cookies.set(NOM_COOKIE, await creer_session(session, alice))
    await _fixer_expiration(session, alice, -timedelta(seconds=1))

    reponse = await client_de_test.get("/qui")

    assert reponse.status_code == 401
