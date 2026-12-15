#!/usr/bin/env bash
# Registra Kommando sull'App Store (una volta) e pubblica un release.
# Il token si prende da https://apps.nextcloud.com/account/token e si passa in APPSTORE_TOKEN.
# Uso:
#   APPSTORE_TOKEN=... bin/appstore.sh            # registra (se serve) + pubblica l'ultimo release GitHub
#   APPSTORE_TOKEN=... bin/appstore.sh verify     # solo verifica che sia arrivato
set -euo pipefail
cd "$(dirname "$0")/.."
APP=kommando
REPO="Mikweb2025-design/kommando"
API="https://apps.nextcloud.com/api/v1"
CERT="$HOME/.nextcloud/certificates/$APP.crt"
KEY="$HOME/.nextcloud/certificates/$APP.key"
VERSION="$(sed -n 's:.*<version>\(.*\)</version>.*:\1:p' appinfo/info.xml | head -n1)"
DOWNLOAD="https://github.com/$REPO/releases/download/v$VERSION/$APP-$VERSION.tar.gz"

verify() {
	# l'elenco completo (apps.json) e' servito da CDN e resta indietro: qui si usa l'endpoint per versione
	# (una sola richiesta: lo store limita le API per IP e risponde 429 se si insiste)
	local code
	code="$(curl -sS -o /tmp/nc-ka-35.json -w "%{http_code}" "$API/platform/35.0.0/apps.json?x=$(date +%s%N)")"
	# lo store limita per IP: a volte una delle due famiglie di indirizzi e' in castigo, l'altra no
	if [ "$code" = 429 ]; then
		code="$(curl -4 -sS -o /tmp/nc-ka-35.json -w "%{http_code}" "$API/platform/35.0.0/apps.json?x=$(date +%s%N)")"
	fi
	case "$code" in
	200) : ;;
	429) echo "store in rate limit (429): riprova tra qualche minuto"; return 2 ;;
	*) echo "risposta inattesa dallo store: HTTP $code"; return 2 ;;
	esac
	python3 - "$VERSION" <<'PY'
import json, sys
want = sys.argv[1]
apps = {a["id"]: a for a in json.load(open("/tmp/nc-ka-35.json"))}
a = apps.get("kommando")
if not a:
	print("NON presente nell'App Store")
	sys.exit(1)
rel = [r["version"] for r in a["releases"]]
print("presente:", a["translations"]["en"]["name"], "| release:", ", ".join(rel))
print("pagina: https://apps.nextcloud.com/apps/kommando")
print("OK" if want in rel else "versione %s non ancora pubblicata" % want)
PY
}

if [ "${1:-}" = "verify" ]; then verify; exit $?; fi

: "${APPSTORE_TOKEN:?manca APPSTORE_TOKEN (https://apps.nextcloud.com/account/token)}"
[ -f "$CERT" ] && [ -f "$KEY" ] || { echo "mancano certificato o chiave in ~/.nextcloud/certificates" >&2; exit 1; }

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
curl -fsSL -o "$TMP/app.tar.gz" "$DOWNLOAD"
openssl dgst -sha512 -sign "$KEY" "$TMP/app.tar.gz" | openssl base64 > "$TMP/release.sig"
echo -n "$APP" | openssl dgst -sha512 -sign "$KEY" | openssl base64 > "$TMP/register.sig"

python3 - "$CERT" "$TMP/register.sig" "$TMP/release.sig" "$DOWNLOAD" > "$TMP/register.json" <<'PY'
import json, sys
cert = open(sys.argv[1]).read()
reg = open(sys.argv[2]).read().strip()
print(json.dumps({"certificate": cert, "signature": reg, "is_enterprise_only": False}))
PY
python3 - "$TMP/release.sig" "$DOWNLOAD" > "$TMP/release.json" <<'PY'
import json, sys
print(json.dumps({"download": sys.argv[2], "signature": open(sys.argv[1]).read().strip(), "nightly": False}))
PY

echo "== registro app (201 = nuova, 204 = gia' registrata)"
curl -sS -o "$TMP/reg.out" -w "%{http_code}\n" -X POST "$API/apps" \
	-H "Authorization: Token $APPSTORE_TOKEN" -H "Content-Type: application/json" --data @"$TMP/register.json"
cat "$TMP/reg.out"; echo

echo "== pubblico release $VERSION"
curl -sS -o "$TMP/rel.out" -w "%{http_code}\n" -X POST "$API/apps/releases" \
	-H "Authorization: Token $APPSTORE_TOKEN" -H "Content-Type: application/json" --data @"$TMP/release.json"
cat "$TMP/rel.out"; echo

echo "== verifica (lo store scarica l'archivio, puo' volerci qualche secondo)"
for i in 1 2 3 4 5 6; do
	sleep 15
	rc=0; verify || rc=$?
	[ "$rc" = 0 ] && exit 0
	[ "$rc" = 2 ] && exit 2
done
exit 1
