# CLAUDE.md

Repères pour travailler dans ce repo (lu automatiquement par Claude Code ; utile aussi à tout
contributeur). Pour installer et lancer le projet, voir le [README](README.md).

## Le projet

ZEvent Memory : application web d'ouverture de boosters de cartes. Monorepo :

- `backend/` : API FastAPI, SQLAlchemy 2 async (asyncpg), Alembic, pydantic-settings. Python 3.14, uv.
- `frontend/` : React 19 + TypeScript (Vite), Tailwind CSS v4 (couleurs du site dans `@theme` de
  `src/index.css`, CSS classique à côté pour les effets), Vitest. Node 24, npm.
- `scripts/fetch_cards.py` : génère `data/cards/cards.json` et télécharge les images.
- Base : PostgreSQL 19 en Docker (`compose.yaml`, seul service en Docker en dev).

## Commandes

Backend, depuis `backend/` :

```sh
uv run pytest                     # tests (PostgreSQL doit tourner)
uv run ruff check . ../scripts    # lint
uv run ruff format . ../scripts   # formatage
uv run mypy src tests             # types (mode strict)
uv run alembic upgrade head       # applique les migrations à la base de dev
uv run alembic check              # échoue si un modèle a changé sans migration
uv run python -m app.import_cards # importe data/cards/cards.json (idempotent, ne supprime rien)
uv run python -m app.creer_admin <pseudo>  # donne les droits d'admin à un compte déjà inscrit
```

Frontend, depuis `frontend/` : `npm run lint`, `npm run format:check`, `npm test`, `npm run build`.

Tout d'un coup, depuis la racine : `pre-commit run --all-files`.

Image de prod de l'API, depuis la **racine** (le contexte doit contenir `data/cards/cards.json`) :
`docker build -f backend/Dockerfile -t zevent-memory-api .`
Image de prod du front (nginx), depuis la racine : `docker build -t zevent-memory-front frontend`

La CI (job `docker`) construit ces deux images à chaque PR et ne les publie sur GHCR que sur
`main`, sous `ghcr.io/paulcirs/zevent-memory-{api,front}:<hash complet du commit>`.

Sauvegardes de la base de prod (pile `deploy/compose.yaml` démarrée) : `deploy/backup.sh`
(pg_dump + rotation 7 quotidiennes / 4 hebdomadaires / 6 mensuelles dans `$BACKUP_DIR`) et
`deploy/restore.sh <fichier.dump>` (remplace la base, après une sauvegarde de sécurité).

Déploiement, sur le serveur dans le clone du repo : `deploy/deploy.sh <hash complet d'un
commit de main>` (checkout du commit, images GHCR, sauvegarde, migrations, import des cartes,
redémarrage). Revenir en arrière = relancer avec la version précédente.

## Conventions

- Code, commentaires, noms de tests, messages de commit et docs : **en français**.
- Une branche par tâche (`feat/…`, `fix/…`, `docs/…`, `test/…`), une PR par sous-issue avec
  `Closes #N`. `main` est protégée : la CI (jobs `backend` et `frontend`) doit passer.
- Commits au format Conventional Commits ; merge en squash.
- Le modèle (`backend/src/app/models.py`) et sa migration vont dans la même PR. On ne modifie
  jamais une migration déjà mergée : on en écrit une nouvelle.
- Valeurs fixes (rareté, variante…) : colonne texte + contrainte CHECK, pas d'ENUM PostgreSQL.
- Dates : toujours `DateTime(timezone=True)` (mappé automatiquement pour `datetime`).
- Images : stockées en base sous forme de chemin relatif (`large/…webp`), jamais d'URL absolue.

## Pièges connus

- **`127.0.0.1`, pas `localhost`** dans `DATABASE_URL` : sous Windows, `localhost` essaie d'abord
  l'IPv6 et la connexion met plus de 2 minutes à échouer.
- **Relire chaque migration autogénérée** (`alembic revision --autogenerate`). Alembic ne voit pas :
  un changement de liste dans une contrainte CHECK, un renommage (il propose suppression + création,
  donc perte de données), certains index partiels, les index sur expression
  (`lower(username)`). Les noms de contraintes suivent la convention
  `NAMING_CONVENTION` de `models.py`.
- **Les tests ne touchent jamais la base de dev** : `tests/conftest.py` bascule sur
  `<base>_test`, la recrée et la migre à chaque lancement ; chaque test tourne dans une transaction
  annulée. Utiliser les fixtures existantes (`session`, `client`…) plutôt qu'ouvrir sa propre
  connexion. Seule exception : les tests de concurrence (un verrou ne bloque qu'une AUTRE
  transaction) commitent pour de bon, puis suppriment leurs données (fixture `base_commitee`
  de `tests/test_routes_ouverture.py`).
- **Images des cartes hors Git** (contenu protégé) : `data/cards/large/` et `thumb/` sont ignorés,
  et un hook pre-commit refuse tout ajout forcé. `cards.json`, lui, est versionné et n'est pas
  reformaté (exclu de pre-commit).
- **`cards.position` est une contrainte unique DIFFÉRÉE** (vérifiée au COMMIT) : l'import peut
  décaler toutes les positions. Les tests ne commitent jamais : pour vérifier une contrainte
  différée dans un test, exécuter `SET CONSTRAINTS ALL IMMEDIATE`. Alembic ne détecte pas un
  changement de `deferrable` : migration à la main.
- La table des sessions utilisateur s'appelle `sessions`, mais le modèle Python est `UserSession`
  (pour ne pas confondre avec la session SQLAlchemy).
- **Plugin Prettier de Tailwind désigné par son CHEMIN** dans `frontend/.prettierrc.json` : le
  hook pre-commit lance Prettier depuis la racine, où un nom de paquet ne serait pas trouvé
  (il est installé dans `frontend/node_modules`). La racine garde sa propre `.prettierrc.json`.
- **Vitest « failed to find the current suite » sous Windows** : le dossier courant commence par
  `c:` en minuscule (comme le chemin que VS Code donne au projet). Node charge alors deux copies
  de Vitest et tous les fichiers de test échouent. Lancer les tests depuis `C:\…` en majuscule.
- TypeScript est figé en `~6.0` : `typescript-eslint` ne supporte pas encore la version suivante.
- **Config : l'environnement passe avant `.env`**, qui n'est lu que pour les variables absentes.
  Dans un test, supprimer une variable (`monkeypatch.delenv`) la fait relire dans le `.env`
  local : la fixer avec `monkeypatch.setenv`, puis `get_settings.cache_clear()`.
- **Pile de prod (`deploy/compose.yaml`) : projet Compose `zevent-memory-prod`**, distinct de
  celui de dev (`zevent-memory`). Ne jamais lui retirer son `name:` : sur le poste, un
  `down -v` de test effacerait le volume de la base de dev. Sa config est `deploy/.env`
  (modèle `deploy/.env.example`).
- `.env` n'est jamais versionné ; le modèle est `.env.example`. En CI, la config passe par les
  variables d'environnement du workflow.
