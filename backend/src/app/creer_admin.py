"""Donne les droits d'admin à un compte existant.

    uv run python -m app.creer_admin <pseudo>

Le compte se crée d'abord normalement, par l'inscription sur le site. Cette commande ne touche
à aucun mot de passe : rien de secret ne passe dans le terminal ni dans son historique.

Pourquoi une commande et pas une route : il faut bien un premier admin, et seul quelqu'un qui
a accès au serveur (et donc à la base) peut le désigner. Aucune requête HTTP ne peut le faire.
"""

import argparse
import asyncio
import sys

from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_engine, get_sessionmaker
from app.joueurs import trouver_joueur


async def promouvoir_admin(db: AsyncSession, pseudo: str) -> str:
    """Passe `pseudo` admin et renvoie le message à afficher. Ne commite pas.

    Lève LookupError si le pseudo n'existe pas.
    """
    user = await trouver_joueur(db, pseudo)
    if user is None:
        raise LookupError(f"Aucun joueur ne s'appelle {pseudo!r}. Inscris-toi d'abord sur le site.")
    if user.is_admin:
        return f"{user.username} est déjà admin, rien à faire."
    user.is_admin = True
    return f"{user.username} est maintenant admin."


async def main(pseudo: str) -> int:
    try:
        # session.begin() : COMMIT si tout s'est bien passé, ROLLBACK si une exception sort.
        async with get_sessionmaker()() as db, db.begin():
            message = await promouvoir_admin(db, pseudo)
    except LookupError as erreur:
        print(erreur, file=sys.stderr)
        return 1
    finally:
        await get_engine().dispose()
    print(message)
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Donne les droits d'admin à un compte existant.")
    parser.add_argument("pseudo")
    # Code de sortie 1 en cas d'erreur : un script qui enchaîne les commandes s'arrête.
    sys.exit(asyncio.run(main(parser.parse_args().pseudo)))
