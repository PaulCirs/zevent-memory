# Image de prod de l'API. À construire depuis la RACINE du repo (le contexte doit contenir
# data/cards/cards.json, lu par l'import des cartes) :
#
#   docker build -f backend/Dockerfile -t zevent-memory-api .
#
# Les fichiers envoyés à Docker sont filtrés par backend/Dockerfile.dockerignore.
#
# Deux étapes (multi-stage) : « build » installe les dépendances avec uv, l'image finale ne
# reçoit que le résultat. uv et son cache ne partent donc pas en prod.

# Les images de base sont écrites en toutes lettres dans des lignes FROM (pas de variable
# ARG, pas de COPY --from=<image>) : Dependabot ne surveille que les FROM explicites.

# uv, déclaré comme une étape à part pour que Dependabot le voie. Rien n'y est construit :
# on y prend juste le binaire uv (version figée).
FROM ghcr.io/astral-sh/uv:0.13.13 AS uv

# --- Étape 1 : installation des dépendances ---------------------------------------------
# Même image Python que l'étape finale : le .venv pointe vers /usr/local/bin/python3, qui
# doit exister à l'identique. Dependabot met à jour les deux FROM dans la même PR.
FROM python:3.15-slim AS build

COPY --from=uv /uv /usr/local/bin/uv

# COMPILE_BYTECODE : précompile les .py (démarrage plus rapide, rien à écrire au lancement).
# LINK_MODE=copy : copie les paquets au lieu de liens vers le cache (absent de l'image finale).
# PYTHON_DOWNLOADS=never : utilise le Python de l'image, n'en télécharge jamais un autre.
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never

WORKDIR /app/backend

# D'abord les dépendances seules (sans notre code) : Docker garde cette couche en cache tant
# que pyproject.toml et uv.lock ne changent pas. Modifier le code ne réinstalle donc rien.
# --locked : échoue si uv.lock n'est pas à jour. --no-dev : ni pytest, ni mypy, ni ruff.
COPY backend/pyproject.toml backend/uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-dev --no-install-project

# Puis notre code, et l'installation du projet lui-même (rapide : tout le reste est là).
COPY backend/README.md backend/alembic.ini ./
COPY backend/src ./src
COPY backend/migrations ./migrations
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-dev

# --- Étape 2 : image finale -------------------------------------------------------------
FROM python:3.15-slim

# Utilisateur sans droits : si une faille permet d'exécuter du code dans le conteneur,
# l'attaquant n'y est pas root.
RUN groupadd --system app && useradd --system --gid app --no-create-home app

WORKDIR /app/backend
# Code, migrations et .venv. Le projet est installé en mode « éditable » : le .venv pointe
# vers src/, et les chemins calculés depuis le code (cards.json, .env) restent ceux du repo.
COPY --from=build /app/backend ./
COPY data/cards/cards.json /app/data/cards/cards.json

# PATH : `uvicorn`, `alembic`, `python` désignent ceux du .venv.
# PYTHONUNBUFFERED : les logs sortent tout de suite (docker logs), sans tampon.
ENV PATH=/app/backend/.venv/bin:$PATH \
    PYTHONUNBUFFERED=1

USER app
EXPOSE 8000

# Docker interroge /api/health toutes les 30 s. Il répond 503 si la base est injoignable :
# le conteneur passe alors « unhealthy », ce qui se voit dans `docker ps`.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=3)"]

# Pas de --reload (c'est pour le dev). 0.0.0.0 : écoute sur toutes les interfaces du
# conteneur, sinon nginx (un autre conteneur) ne pourrait pas le joindre.
# Les migrations et l'import des cartes ne sont pas lancés ici : deploy.sh les exécute avant
# de redémarrer l'API (une sauvegarde d'abord, et un échec arrête le déploiement).
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
