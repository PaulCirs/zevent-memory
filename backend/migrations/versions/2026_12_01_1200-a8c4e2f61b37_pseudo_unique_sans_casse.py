"""pseudo unique sans tenir compte des majuscules

Écrite à la main : Alembic ne sait pas bien comparer un index sur expression (lower(...)).

La contrainte unique sur `username` est remplacée par un index unique sur `lower(username)`.
Si la base contenait déjà deux pseudos ne différant que par la casse (« Alice » et « alice »),
la création de l'index échouerait : il faudrait d'abord renommer l'un des deux joueurs.

Revision ID: a8c4e2f61b37
Revises: 5d1e3a7c9b20
Create Date: 2026-12-01 12:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# Identifiants de la migration : Alembic les enchaîne pour connaître l'ordre.
revision: str = "a8c4e2f61b37"
down_revision: str | Sequence[str] | None = "5d1e3a7c9b20"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Le nouvel index d'abord, l'ancienne contrainte ensuite : les pseudos restent protégés
    # à chaque instant (le tout tourne de toute façon dans la transaction de la migration).
    op.create_index("uq_users_username_lower", "users", [sa.text("lower(username)")], unique=True)
    op.drop_constraint("uq_users_username", "users", type_="unique")


def downgrade() -> None:
    op.create_unique_constraint("uq_users_username", "users", ["username"])
    op.drop_index("uq_users_username_lower", table_name="users")
