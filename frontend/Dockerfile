# Image de prod du front : les fichiers construits par Vite, servis par nginx.
# À construire depuis le dossier frontend/ :
#
#   docker build -t zevent-memory-front frontend
#
# Deux étapes : Node construit le site, l'image finale ne garde que nginx et le résultat
# (quelques centaines de Ko). Ni Node ni node_modules ne partent en prod.

# --- Étape 1 : construction du site -------------------------------------------------------
FROM node:24-alpine AS build
WORKDIR /app

# D'abord les dépendances seules : couche gardée en cache tant que package-lock.json ne
# change pas. npm ci installe exactement les versions du lock (et échoue s'il n'est pas à
# jour), contrairement à npm install qui peut le modifier.
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

# Puis le code : vérification des types (tsc) et construction dans dist/.
COPY . .
RUN npm run build

# --- Étape 2 : image finale ---------------------------------------------------------------
# nginx-unprivileged : nginx officiel, mais lancé sans droits root (écoute donc sur le port
# 8080 : les ports sous 1024 sont réservés à root).
FROM nginxinc/nginx-unprivileged:1.30-alpine

# Demande à l'image de lire le DNS du conteneur (celui de Docker) et de le mettre dans
# ${NGINX_LOCAL_RESOLVERS}, utilisé par la directive resolver de nginx.conf.template.
ENV NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1

COPY nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/index.html"]
