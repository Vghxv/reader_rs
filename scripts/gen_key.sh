#!/usr/bin/env bash
# One-time: create the RSA key that pins the unpacked extension's ID.
# Prints the base64 public key (goes into extension/manifest.json "key")
# and the derived extension ID (goes into src/install.rs EXTENSION_ID).
# key.pem itself is only needed to pack a .crx; keep it out of version control.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ! -f key.pem ]]; then
  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out key.pem 2>/dev/null
fi
pub_b64=$(openssl pkey -in key.pem -pubout -outform DER | base64 -w0)
ext_id=$(openssl pkey -in key.pem -pubout -outform DER | sha256sum | head -c32 | tr '0-9a-f' 'a-p')
echo "key: $pub_b64"
echo "id:  $ext_id"
