#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
npm run build
./node_modules/.bin/esbuild desktop/search-engine.cjs --bundle --minify --legal-comments=linked --target=safari16 --format=iife --global-name=MoseSearch --footer:js='if (typeof module !== "undefined") module.exports = MoseSearch;' --outfile=build/web/search-runtime.cjs
./node_modules/.bin/esbuild web/legacy-environment.js --bundle --minify --legal-comments=linked --target=safari16 --outfile=build/web/legacy-environment.js
cp web/vendor/js-sequence-diagrams/sequence-diagram-raphael-min.js build/web/
cp web/index.html web/style.css web/export.css web/export.html web/export-image-layout.js web/conversion-formats.json node_modules/katex/dist/katex.min.css build/web/
mkdir -p build/web/fonts
cp node_modules/katex/dist/fonts/*.woff2 build/web/fonts/
