"""Tests de l'inscription (POST /api/inscription, dans app.routes.connexion)."""

import pytest
from httpx2 import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import User, UserSession
from app.mots_de_passe import hacher, verifier
from app.sessions import NOM_COOKIE

pytestmark = pytest.mark.anyio

BOB = {"username": "Bob", "password": "douze caractères"}


async def _joueur(session: AsyncSession, username: str) -> User | None:
    return await session.scalar(select(User).where(User.username == username))


async def _nombre_de_sessions(session: AsyncSession) -> int:
    return await session.scalar(select(func.count()).select_from(UserSession)) or 0


# --- Cas qui fonctionnent -------------------------------------------------------------------


async def test_l_inscription_cree_le_joueur_et_repond_201(
    client: AsyncClient, session: AsyncSession
) -> None:
    reponse = await client.post("/api/inscription", json=BOB)

    assert reponse.status_code == 201
    assert reponse.json() == {"username": "Bob", "is_admin": False}
    assert await _joueur(session, "Bob") is not None


async def test_le_mot_de_passe_est_stocke_hache(client: AsyncClient, session: AsyncSession) -> None:
    await client.post("/api/inscription", json=BOB)

    user = await _joueur(session, "Bob")
    assert user is not None
    assert user.password_hash != BOB["password"]
    assert verifier(user.password_hash, BOB["password"])


async def test_l_inscription_connecte_directement(client: AsyncClient) -> None:
    reponse = await client.post("/api/inscription", json=BOB)

    assert "HttpOnly" in reponse.headers["set-cookie"]
    # Le client renvoie le cookie reçu : le joueur est connecté sans passer par /connexion.
    moi = await client.get("/api/moi")
    assert moi.status_code == 200
    assert moi.json()["username"] == "Bob"


async def test_on_peut_se_connecter_avec_le_compte_cree(client: AsyncClient) -> None:
    await client.post("/api/inscription", json=BOB)
    await client.post("/api/deconnexion")

    reponse = await client.post("/api/connexion", json=BOB)

    assert reponse.status_code == 200


async def test_s_inscrire_depuis_un_navigateur_connecte_remplace_la_session(
    client: AsyncClient, session: AsyncSession
) -> None:
    await client.post("/api/inscription", json=BOB)
    await client.post("/api/inscription", json={**BOB, "username": "Carole"})

    assert await _nombre_de_sessions(session) == 1
    assert (await client.get("/api/moi")).json()["username"] == "Carole"


@pytest.mark.parametrize("username", ["abc", "a" * 20, "Bob_42", "jean-paul", "___"])
async def test_pseudos_acceptes(client: AsyncClient, username: str) -> None:
    reponse = await client.post("/api/inscription", json={**BOB, "username": username})

    assert reponse.status_code == 201


@pytest.mark.parametrize(
    "password", ["a" * 12, "a" * 256, "            ", "mot de passe sans règle"]
)
async def test_mots_de_passe_acceptes(client: AsyncClient, password: str) -> None:
    # Aucune règle de composition : seule la longueur compte.
    reponse = await client.post("/api/inscription", json={**BOB, "password": password})

    assert reponse.status_code == 201


# --- Refus ----------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "username",
    [
        "ab",  # trop court
        "a" * 21,  # trop long
        "jean paul",  # espace
        "élodie",  # lettre accentuée
        "аlice",  # « а » cyrillique : ressemble à alice
        "bob!",
        "bob\n",  # retour à la ligne final : le $ de la regex ne doit pas le laisser passer
        "",
    ],
)
async def test_pseudos_refuses(client: AsyncClient, session: AsyncSession, username: str) -> None:
    reponse = await client.post("/api/inscription", json={**BOB, "username": username})

    assert reponse.status_code == 422
    assert await session.scalar(select(func.count()).select_from(User)) == 0


@pytest.mark.parametrize("password", ["a" * 11, "a" * 257, ""])
async def test_mots_de_passe_refuses(client: AsyncClient, password: str) -> None:
    reponse = await client.post("/api/inscription", json={**BOB, "password": password})

    assert reponse.status_code == 422


async def test_un_pseudo_deja_pris_repond_409(client: AsyncClient, session: AsyncSession) -> None:
    session.add(User(username="bob", password_hash=hacher("autre mot de passe")))
    await session.flush()

    # « Bob » contre « bob » : la casse ne compte pas.
    reponse = await client.post("/api/inscription", json=BOB)

    assert reponse.status_code == 409
    assert reponse.json() == {"detail": "Ce pseudo est déjà pris"}
    assert "set-cookie" not in reponse.headers


async def test_apres_un_409_la_session_reste_utilisable(
    client: AsyncClient, session: AsyncSession
) -> None:
    # Le SAVEPOINT annule seulement l'insertion ratée : la requête suivante marche.
    await client.post("/api/inscription", json=BOB)
    await client.post("/api/inscription", json={**BOB, "username": "BOB"})

    reponse = await client.post("/api/inscription", json={**BOB, "username": "Carole"})

    assert reponse.status_code == 201
    assert client.cookies.get(NOM_COOKIE) is not None
