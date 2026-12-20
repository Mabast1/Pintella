#!/bin/sh
# Copies the extension next to this folder and points it at the local meetings service.
set -e
cd "$(dirname "$0")"
rm -rf ext && mkdir ext && cp ../demo-extension/*.js ../demo-extension/*.html ../demo-extension/manifest.json ext/ && cp -r ../demo-extension/icons ext/
sed -i.bak "s#wss://meet.pintella.ai/v1/browser/live#ws://127.0.0.1:8787/v1/browser/live#; s#https://meet.pintella.ai/connect#http://127.0.0.1:8787/connect#" ext/background.js
sed -i.bak 's#https://meet.pintella.ai#http://127.0.0.1:8787#g' ext/manifest.json
rm -f ext/*.bak
# "prepare.sh ext" only refreshes the extension copy (the suite does this on every run).
[ "$1" = ext ] && exit 0
[ -f site/suite/clip.webm ] || ffmpeg -loglevel error -y -f lavfi -i testsrc=size=640x360:rate=15 -t 20 -c:v libvpx -b:v 300k site/suite/clip.webm
node keys.mjs
[ -f .dev.vars ] || echo "TILE_SECRET=$(node -e "console.log(require('crypto').randomBytes(24).toString('hex'))")" > .dev.vars
