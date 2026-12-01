"""Tests des routes admin (app.routes.admin) et de la dépendance admin_courant."""

import pytest
from httpx2 import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import User, UserSession
from app.mots_de_passe import hacher, verifier

pytestmark = pytest.mark.anyio

MOT_DE_PASSE = "mot de passe de test"
NOUVEAU = {"password": "nouveau mot de passe"}
URL_BOB = "/api/admin/joueurs/Bob/mot-de-passe"


async def _creer(session: AsyncSession, username: str, *, is_admin: bool = False) -> User:
    user = User(username=username, password_hash=hacher(MOT_DE_PASSE), is_admin=is_admin)
    session.add(user)
    await session.flush()
    return user


@pytest.fixture
async def admin(session: AsyncSession) -> User:
    return await _creer(session, "Admin", is_admin=True)


@pytest.fixture
async def bob(session: AsyncSession) -> User:
    return await _creer(session, "Bob")


async def _se_connecter(client: AsyncClient, username: str) -> None:
    reponse = await client.post(
        "/api/connexion", json={"username": username, "password": MOT_DE_PASSE}
    )
    assert reponse.status_code == 200


async def _sessions_de(session: AsyncSession, user: User) -> int:
    requete = select(func.count()).where(UserSession.user_id == user.id)
    return await session.scalar(requete) or 0


# --- Accès ----------------------------------------------------------------------------------


@pytest.mark.usefixtures("bob")
async def test_sans_connexion_repond_401(client: AsyncClient) -> None:
    reponse = await client.post(URL_BOB, json=NOUVEAU)

    assert reponse.status_code == 401


@pytest.mark.usefixtures("bob")
async def test_un_joueur_qui_n_est_pas_admin_recoit_403(client: AsyncClient) -> None:
    await _se_connecter(client, "Bob")

    reponse = await client.post(URL_BOB, json=NOUVEAU)

    assert reponse.status_code == 403


async def test_un_refus_ne_change_pas_le_mot_de_passe(client: AsyncClient, bob: User) -> None:
    await _se_connecter(client, "Bob")
    await client.post(URL_BOB, json=NOUVEAU)

    assert verifier(bob.password_hash, MOT_DE_PASSE)


# --- Réinitialisation -----------------------------------------------------------------------


@pytest.mark.usefixtures("admin")
async def test_l_admin_reinitialise_le_mot_de_passe(client: AsyncClient, bob: User) -> None:
    await _se_connecter(client, "Admin")

    reponse = await client.post(URL_BOB, json=NOUVEAU)

    assert reponse.status_code == 204
    assert verifier(bob.password_hash, NOUVEAU["password"])
    assert not verifier(bob.password_hash, MOT_DE_PASSE)


@pytest.mark.usefixtures("admin", "bob")
async def test_bob_se_connecte_avec_le_nouveau_mot_de_passe(client: AsyncClient) -> None:
    await _se_connecter(client, "Admin")
    await client.post(URL_BOB, json=NOUVEAU)

    ancien = await client.post("/api/connexion", json={"username": "Bob", "password": MOT_DE_PASSE})
    nouveau = await client.post("/api/connexion", json={"username": "Bob", **NOUVEAU})

    assert ancien.status_code == 401
    assert nouveau.status_code == 200


@pytest.mark.usefixtures("admin")
async def test_le_pseudo_est_cherche_sans_tenir_compte_de_la_casse(
    client: AsyncClient, bob: User
) -> None:
    await _se_connecter(client, "Admin")

    reponse = await client.post("/api/admin/joueurs/bOB/mot-de-passe", json=NOUVEAU)

    assert reponse.status_code == 204
    assert verifier(bob.password_hash, NOUVEAU["password"])


@pytest.mark.usefixtures("admin")
async def test_un_pseudo_inconnu_repond_404(client: AsyncClient) -> None:
    await _se_connecter(client, "Admin")

    reponse = await client.post("/api/admin/joueurs/Personne/mot-de-passe", json=NOUVEAU)

    assert reponse.status_code == 404


@pytest.mark.usefixtures("admin")
async def test_le_nouveau_mot_de_passe_suit_les_regles_de_l_inscription(
    client: AsyncClient, bob: User
) -> None:
    await _se_connecter(client, "Admin")

    reponse = await client.post(URL_BOB, json={"password": "onze carac."})

    assert reponse.status_code == 422
    assert verifier(bob.password_hash, MOT_DE_PASSE)


async def test_la_reinitialisation_deconnecte_le_joueur_partout(
    client: AsyncClient, session: AsyncSession, admin: User, bob: User
) -> None:
    # Bob est connecté (cookie oublié ensuite par le client, sa session reste en base).
    await _se_connecter(client, "Bob")
    client.cookies.clear()
    await _se_connecter(client, "Admin")

    await client.post(URL_BOB, json=NOUVEAU)

    assert await _sessions_de(session, bob) == 0
    # La session de l'admin, elle, n'est pas touchée.
    assert await _sessions_de(session, admin) == 1
