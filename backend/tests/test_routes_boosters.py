"""Tests de GET /api/boosters (app.routes.boosters)."""

from datetime import datetime, timedelta

import pytest
from httpx2 import AsyncClient
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import User
from app.regles import REGLES

pytestmark = pytest.mark.anyio


@pytest.fixture
async def alice(client: AsyncClient, session: AsyncSession) -> User:
    """Alice vient de s'inscrire : son client est connecté."""
    reponse = await client.post(
        "/api/inscription", json={"username": "alice", "password": "un mot de passe long"}
    )
    assert reponse.status_code == 201
    user = await session.scalar(select(User).where(User.username == "alice"))
    assert user is not None
    return user


async def _maintenant(session: AsyncSession) -> datetime:
    # now() de PostgreSQL = l'heure du DÉBUT de la transaction. Le test tourne dans une seule
    # transaction : c'est donc le même instant pour le test et pour la route.
    # Annotation explicite : SQLAlchemy ne connaît pas le type que renvoie func.now().
    maintenant: datetime | None = await session.scalar(select(func.now()))
    assert maintenant is not None
    return maintenant


async def _fixer_stock(session: AsyncSession, user: User, nombre: int, il_y_a: timedelta) -> None:
    """Donne à `user` `nombre` boosters, enregistrés il y a `il_y_a`."""
    await session.execute(
        update(User)
        .where(User.id == user.id)
        .values(booster_stock=nombre, booster_stock_at=func.now() - il_y_a)
    )


async def test_sans_connexion_repond_401(client: AsyncClient) -> None:
    reponse = await client.get("/api/boosters")
    assert reponse.status_code == 401


async def test_un_nouveau_compte_a_le_stock_de_depart(client: AsyncClient, alice: User) -> None:
    # La valeur par défaut de la colonne (models.py) et REGLES.stock_depart doivent rester
    # égales : ce test casse si l'une change sans l'autre.
    assert alice.booster_stock == REGLES.stock_depart


async def test_renvoie_le_stock_et_la_prochaine_recharge(
    client: AsyncClient, session: AsyncSession, alice: User
) -> None:
    reponse = await client.get("/api/boosters")

    assert reponse.status_code == 200
    corps = reponse.json()
    assert corps["stock"] == REGLES.stock_depart
    attendu = await _maintenant(session) + REGLES.duree_recharge
    assert datetime.fromisoformat(corps["prochaine_recharge"]) == attendu


async def test_compte_les_recharges_depuis_le_dernier_enregistrement(
    client: AsyncClient, session: AsyncSession, alice: User
) -> None:
    await _fixer_stock(session, alice, 10, il_y_a=timedelta(hours=3, minutes=40))

    corps = (await client.get("/api/boosters")).json()

    assert corps["stock"] == 13
    # 3 h 40 écoulées : le 14e booster arrive dans 20 minutes.
    attendu = await _maintenant(session) + timedelta(minutes=20)
    assert datetime.fromisoformat(corps["prochaine_recharge"]) == attendu


async def test_stock_plein_sans_prochaine_recharge(
    client: AsyncClient, session: AsyncSession, alice: User
) -> None:
    await _fixer_stock(session, alice, 40, il_y_a=timedelta(days=3))

    corps = (await client.get("/api/boosters")).json()

    assert corps == {"stock": REGLES.stock_max, "prochaine_recharge": None}


async def test_stock_vide(client: AsyncClient, session: AsyncSession, alice: User) -> None:
    await _fixer_stock(session, alice, 0, il_y_a=timedelta(minutes=15))

    corps = (await client.get("/api/boosters")).json()

    assert corps["stock"] == 0
    attendu = await _maintenant(session) + timedelta(minutes=45)
    assert datetime.fromisoformat(corps["prochaine_recharge"]) == attendu


async def test_une_date_dans_le_futur_ne_retire_rien(
    client: AsyncClient, session: AsyncSession, alice: User
) -> None:
    await _fixer_stock(session, alice, 10, il_y_a=-timedelta(hours=2))

    corps = (await client.get("/api/boosters")).json()

    assert corps["stock"] == 10


async def test_la_prochaine_recharge_porte_son_fuseau_horaire(
    client: AsyncClient, alice: User
) -> None:
    # Sans fuseau, le navigateur l'interpréterait en heure locale du joueur : décalage d'une
    # ou deux heures sur le compte à rebours.
    corps = (await client.get("/api/boosters")).json()

    assert datetime.fromisoformat(corps["prochaine_recharge"]).tzinfo is not None


async def test_la_lecture_du_stock_ne_modifie_pas_la_base(
    client: AsyncClient, session: AsyncSession, alice: User
) -> None:
    await _fixer_stock(session, alice, 10, il_y_a=timedelta(hours=5))

    await client.get("/api/boosters")

    # Relu en base (populate_existing : sans lui, SQLAlchemy rendrait l'objet déjà en mémoire).
    relu = await session.scalar(
        select(User).where(User.id == alice.id).execution_options(populate_existing=True)
    )
    assert relu is not None
    assert relu.booster_stock == 10
