#!/bin/sh
# Build and (re)start the local Code Space. Your projects are in ~/deviant-code.
set -e
cd "$(dirname "$0")/.."
docker build -f local/Dockerfile -t deviant-local .
docker rm -f deviant-local >/dev/null 2>&1 || true
mkdir -p "$HOME/deviant-code"
ports="-p 127.0.0.1:4455:4455"
for p in 3000 5173 8000 8080; do ports="$ports -p 127.0.0.1:$p:$p"; done
docker run -d --name deviant-local --restart unless-stopped $ports -v "$HOME/deviant-code:/vercel/sandbox" deviant-local
echo "Open http://localhost:4455"
