"""position des cartes : contrainte d'unicité différée

Écrite à la main : Alembic ne détecte pas un changement de `deferrable`.

Revision ID: 5d1e3a7c9b20
Revises: 01121596f972
Create Date: 2026-11-30 12:00:00

"""

from collections.abc import Sequence

from alembic import op

# Identifiants de la migration : Alembic les enchaîne pour connaître l'ordre.
revision: str = "5d1e3a7c9b20"
down_revision: str | Sequence[str] | None = "01121596f972"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # On ne peut pas rendre différée une contrainte existante : on la supprime puis on la
    # recrée avec le même nom. Le tout dans la transaction de la migration : jamais sans contrainte.
    op.drop_constraint("uq_cards_position", "cards", type_="unique")
    op.create_unique_constraint(
        "uq_cards_position", "cards", ["position"], deferrable=True, initially="DEFERRED"
    )


def downgrade() -> None:
    op.drop_constraint("uq_cards_position", "cards", type_="unique")
    op.create_unique_constraint("uq_cards_position", "cards", ["position"])
