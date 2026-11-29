#!/usr/bin/env bash
# Takes the private key of the Android release keystore (PKCS#12) out as PEM, for signing updates
# over the air with the same key that signs the APK. No new secret: the keystore and its password
# are the repository secrets the release already uses.
#   KEYSTORE_PASSWORD=… key-from-keystore.sh <keystore> <alias> <out.pem>
# The PEM is written with mode 600 and must stay in the runner's temporary folder; the workflow
# deletes it at the end. Fails unless the key is exactly the one of the APK signing certificate.
set -euo pipefail
keystore=$1 alias=$2 out=$3
umask 077
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
if ! openssl pkcs12 -in "$keystore" -nocerts -nodes -passin env:KEYSTORE_PASSWORD -out "$tmp/all.pem" 2>"$tmp/err"; then
  # A keystore made with an old Java uses algorithms OpenSSL 3 only reads in legacy mode.
  openssl pkcs12 -legacy -in "$keystore" -nocerts -nodes -passin env:KEYSTORE_PASSWORD -out "$tmp/all.pem" 2>>"$tmp/err" || { echo "::error::The keystore does not open with its password" >&2; exit 1; }
fi
# The key whose friendlyName is the alias (keytool stores aliases in lower case).
awk -v a="$alias" '
  /friendlyName:/ { name = tolower($2) }
  /-----BEGIN (RSA )?PRIVATE KEY-----/ { p = (name == tolower(a)) }
  p { print }
  /-----END (RSA )?PRIVATE KEY-----/ { p = 0 }
' "$tmp/all.pem" > "$tmp/key.pem"
if ! openssl pkey -in "$tmp/key.pem" -out "$tmp/out.pem" 2>/dev/null; then echo "::error::The keystore has no private key named $alias" >&2; exit 1; fi
# The same key as the certificate that signs the APK, or nothing.
keytool -exportcert -rfc -keystore "$keystore" -alias "$alias" -storepass:env KEYSTORE_PASSWORD 2>/dev/null | openssl x509 -pubkey -noout > "$tmp/apk.pub"
openssl pkey -in "$tmp/out.pem" -pubout > "$tmp/key.pub"
if ! cmp -s "$tmp/apk.pub" "$tmp/key.pub"; then echo "::error::The private key is not the key of the APK signing certificate" >&2; exit 1; fi
cp "$tmp/out.pem" "$out"
echo "key-from-keystore: the APK signing key ($alias) is ready to sign updates"
