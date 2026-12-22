FROM node:24-bookworm-slim AS node
FROM amazonlinux:2023
RUN dnf install -y git gcc gcc-c++ make tar gzip unzip findutils which procps-ng psmisc lsof python3 python3-pip
COPY --from=node /usr/local/ /usr/local/
WORKDIR /app
COPY package.json ./
COPY api ./api
COPY lib ./lib
COPY local ./local
COPY public/agent ./public/agent
COPY local/shim/index.js ./node_modules/@vercel/sandbox/index.js
RUN echo '{"name":"@vercel/sandbox","type":"module","main":"index.js"}' > node_modules/@vercel/sandbox/package.json
# getSandboxAuth() only needs this to be set; nothing is sent to Vercel.
ENV VERCEL_OIDC_TOKEN=local PREVIEW_PORTS=3000,5173,8000,8080
CMD ["node", "local/server.mjs"]
