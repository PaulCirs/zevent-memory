"""Routes réservées à l'admin, sous /api/admin. Pas de page : on les appelle directement
(curl, la doc interactive /docs de FastAPI…).

La dépendance `admin_courant` est posée sur le ROUTEUR, pas sur chaque route : toute route
ajoutée ici plus tard sera protégée d'office, impossible de l'oublier.
"""

import asyncio
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.joueurs import trouver_joueur
from app.mots_de_passe import hacher
from app.routes.connexion import NouveauMotDePasse
from app.sessions import admin_courant, supprimer_sessions_du_joueur

router = APIRouter(prefix="/api/admin", dependencies=[Depends(admin_courant)])


class Reinitialisation(BaseModel):
    password: NouveauMotDePasse


@router.post("/joueurs/{username}/mot-de-passe", status_code=status.HTTP_204_NO_CONTENT)
async def reinitialiser_mot_de_passe(
    username: str,
    reinitialisation: Reinitialisation,
    db: Annotated[AsyncSession, Depends(get_session)],
) -> None:
    """Remplace le mot de passe d'un joueur (il n'y a pas de « mot de passe oublié » par
    e-mail) et le déconnecte de partout."""
    user = await trouver_joueur(db, username)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Joueur inconnu")

    user.password_hash = await asyncio.to_thread(hacher, reinitialisation.password)
    # On réinitialise souvent parce que le compte est peut-être compromis : quelqu'un qui
    # aurait volé un cookie de session doit perdre l'accès lui aussi. Le joueur se reconnecte
    # avec le nouveau mot de passe. (Si l'admin réinitialise son propre mot de passe, il est
    # déconnecté aussi : c'est voulu.)
    await supprimer_sessions_du_joueur(db, user)
    await db.commit()
