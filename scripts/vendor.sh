#!/usr/bin/env bash
# Fetches pinned library builds from npm and copies the files the extension needs into
# extension/vendor/. The result is committed, so building and running never need the network.
set -euo pipefail
cd "$(dirname "$0")/.."

PDFJS=6.5.438
KATEX=0.19.1
MARKED=18.4.0
DOMPURIFY=3.5.1

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
fetch() { # name version → extracted package dir
  (cd "$work" && npm pack --silent "$1@$2" >/dev/null)
  mkdir -p "$work/$1"
  tar -xzf "$work/${1}-$2.tgz" -C "$work/$1" --strip-components=1
  echo "$work/$1"
}

out=extension/vendor
rm -rf "$out"
mkdir -p "$out"/{pdfjs,katex,marked,dompurify}

p=$(fetch pdfjs-dist "$PDFJS")
cp "$p/build/pdf.min.mjs" "$p/build/pdf.worker.min.mjs" "$out/pdfjs/"
cp "$p/web/pdf_viewer.mjs" "$p/web/pdf_viewer.css" "$out/pdfjs/"
cp -r "$p/web/images" "$out/pdfjs/" 2>/dev/null || true
for d in cmaps standard_fonts wasm iccs; do
  [[ -d "$p/$d" ]] && cp -r "$p/$d" "$out/pdfjs/"
done
cp "$p/LICENSE" "$out/pdfjs/" 2>/dev/null || true

k=$(fetch katex "$KATEX")
cp "$k/dist/katex.mjs" "$k/dist/katex.min.css" "$out/katex/"
cp -r "$k/dist/fonts" "$out/katex/"
cp "$k/LICENSE" "$out/katex/"

m=$(fetch marked "$MARKED")
cp "$m/lib/marked.esm.js" "$out/marked/"
cp "$m/LICENSE.md" "$out/marked/" 2>/dev/null || true

d=$(fetch dompurify "$DOMPURIFY")
cp "$d/dist/purify.es.mjs" "$out/dompurify/"
cp "$d/LICENSE" "$out/dompurify/"

printf 'pdfjs-dist %s\nkatex %s\nmarked %s\ndompurify %s\n' "$PDFJS" "$KATEX" "$MARKED" "$DOMPURIFY" > "$out/VERSIONS"
du -sh "$out"/*
