"""Tests des routes de connexion (app.routes.connexion)."""

from collections.abc import Iterator

import pytest
from argon2 import PasswordHasher
from httpx2 import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.models import User, UserSession
from app.mots_de_passe import hacher, verifier
from app.routes import connexion
from app.sessions import NOM_COOKIE

pytestmark = pytest.mark.anyio

ALICE = {"username": "alice", "password": "secret123"}


@pytest.fixture
async def alice(session: AsyncSession) -> User:
    user = User(username="alice", password_hash=hacher("secret123"))
    session.add(user)
    await session.flush()
    return user


async def _nombre_de_sessions(session: AsyncSession) -> int:
    return await session.scalar(select(func.count()).select_from(UserSession)) or 0


# --- POST /api/connexion --------------------------------------------------------------------


async def test_la_connexion_renvoie_le_joueur(client: AsyncClient, alice: User) -> None:
    reponse = await client.post("/api/connexion", json=ALICE)

    assert reponse.status_code == 200
    assert reponse.json() == {"username": "alice", "is_admin": False}


async def test_la_connexion_pose_un_cookie_httponly_samesite_lax(
    client: AsyncClient, alice: User
) -> None:
    reponse = await client.post("/api/connexion", json=ALICE)

    cookie = reponse.headers["set-cookie"]
    assert cookie.startswith(f"{NOM_COOKIE}=")
    assert "HttpOnly" in cookie
    assert "SameSite=lax" in cookie
    assert "Max-Age=31536000" in cookie  # 365 jours
    assert "Secure" not in cookie  # COOKIE_SECURE=false dans les tests (conftest.py)


@pytest.fixture
def cookie_secure(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """Simule la prod, où le cookie est Secure."""
    # On fixe la variable au lieu de la supprimer : absente de l'environnement, elle serait
    # relue dans le .env local (pydantic-settings lit l'environnement, PUIS le .env).
    monkeypatch.setenv("COOKIE_SECURE", "true")
    get_settings.cache_clear()
    yield
    # Vide à nouveau le cache : la config suivante relira l'environnement restauré.
    get_settings.cache_clear()


@pytest.mark.usefixtures("cookie_secure")
async def test_hors_dev_le_cookie_est_secure(client: AsyncClient, alice: User) -> None:
    reponse = await client.post("/api/connexion", json=ALICE)

    assert "Secure" in reponse.headers["set-cookie"]


async def test_la_connexion_ignore_la_casse_du_pseudo(
    client: AsyncClient, session: AsyncSession
) -> None:
    session.add(User(username="Alice", password_hash=hacher("secret123")))
    await session.flush()

    reponse = await client.post("/api/connexion", json={**ALICE, "username": "aLiCe"})

    assert reponse.status_code == 200
    # Le joueur est renvoyé avec la casse choisie à l'inscription, pas celle tapée.
    assert reponse.json()["username"] == "Alice"


async def test_la_casse_du_mot_de_passe_compte(client: AsyncClient, alice: User) -> None:
    # Seul le pseudo ignore la casse : « Secret123 » n'est pas « secret123 ».
    reponse = await client.post("/api/connexion", json={**ALICE, "password": "SECRET123"})

    assert reponse.status_code == 401


async def test_un_mauvais_mot_de_passe_est_refuse(
    client: AsyncClient, session: AsyncSession, alice: User
) -> None:
    reponse = await client.post("/api/connexion", json={**ALICE, "password": "Secret123"})

    assert reponse.status_code == 401
    assert "set-cookie" not in reponse.headers
    assert await _nombre_de_sessions(session) == 0


async def test_un_pseudo_inconnu_recoit_le_meme_message_qu_un_mauvais_mot_de_passe(
    client: AsyncClient, alice: User
) -> None:
    pseudo_inconnu = await client.post("/api/connexion", json={**ALICE, "username": "bob"})
    mauvais_mdp = await client.post("/api/connexion", json={**ALICE, "password": "faux"})

    assert pseudo_inconnu.status_code == mauvais_mdp.status_code == 401
    assert pseudo_inconnu.json() == mauvais_mdp.json()


async def test_un_pseudo_inconnu_fait_quand_meme_verifier_un_mot_de_passe(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Protection contre l'attaque temporelle : la réponse doit prendre le temps d'un Argon2.
    hachages_verifies: list[str] = []

    def verifier_espion(hachage: str, mot_de_passe: str) -> bool:
        hachages_verifies.append(hachage)
        return verifier(hachage, mot_de_passe)

    monkeypatch.setattr(connexion, "verifier", verifier_espion)

    await client.post("/api/connexion", json={"username": "personne", "password": "x"})

    assert hachages_verifies == [connexion._HACHAGE_BIDON]


async def test_un_mot_de_passe_trop_long_est_refuse_sans_etre_hache(
    client: AsyncClient, alice: User
) -> None:
    reponse = await client.post("/api/connexion", json={**ALICE, "password": "a" * 257})

    assert reponse.status_code == 422


async def test_un_ancien_hachage_est_remplace_a_la_connexion(
    client: AsyncClient, session: AsyncSession
) -> None:
    ancien = PasswordHasher(time_cost=1, memory_cost=8192).hash("secret123")
    user = User(username="alice", password_hash=ancien)
    session.add(user)
    await session.flush()

    await client.post("/api/connexion", json=ALICE)

    assert user.password_hash != ancien
    assert verifier(user.password_hash, "secret123")


async def test_se_reconnecter_remplace_l_ancienne_session(
    client: AsyncClient, session: AsyncSession, alice: User
) -> None:
    await client.post("/api/connexion", json=ALICE)
    await client.post("/api/connexion", json=ALICE)  # le client renvoie le cookie reçu

    assert await _nombre_de_sessions(session) == 1


# --- GET /api/moi ---------------------------------------------------------------------------


async def test_moi_sans_connexion_repond_401(client: AsyncClient) -> None:
    reponse = await client.get("/api/moi")

    assert reponse.status_code == 401


async def test_moi_apres_connexion_renvoie_le_joueur(client: AsyncClient, alice: User) -> None:
    await client.post("/api/connexion", json=ALICE)

    reponse = await client.get("/api/moi")

    assert reponse.status_code == 200
    assert reponse.json() == {"username": "alice", "is_admin": False}


# --- POST /api/deconnexion ------------------------------------------------------------------


async def test_la_deconnexion_supprime_la_session_et_le_cookie(
    client: AsyncClient, session: AsyncSession, alice: User
) -> None:
    await client.post("/api/connexion", json=ALICE)

    reponse = await client.post("/api/deconnexion")

    assert reponse.status_code == 204
    # Supprimer un cookie = le renvoyer vide avec une durée de vie nulle.
    assert 'session=""' in reponse.headers["set-cookie"]
    assert "Max-Age=0" in reponse.headers["set-cookie"]
    assert await _nombre_de_sessions(session) == 0
    assert (await client.get("/api/moi")).status_code == 401


async def test_l_ancien_jeton_ne_marche_plus_apres_deconnexion(
    client: AsyncClient, alice: User
) -> None:
    # Cas d'un jeton copié avant la déconnexion : il doit être révoqué côté serveur.
    await client.post("/api/connexion", json=ALICE)
    jeton = client.cookies[NOM_COOKIE]
    await client.post("/api/deconnexion")

    client.cookies.set(NOM_COOKIE, jeton)
    reponse = await client.get("/api/moi")

    assert reponse.status_code == 401


async def test_la_deconnexion_sans_session_repond_quand_meme_204(client: AsyncClient) -> None:
    reponse = await client.post("/api/deconnexion")

    assert reponse.status_code == 204
