#!/usr/bin/env bash
# Builds dist/kommando-<version>.tar.gz (top folder "kommando"). Prints the path.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(pwd)"
OUT="${1:-$ROOT/dist}"
VERSION="$(sed -n 's:.*<version>\(.*\)</version>.*:\1:p' appinfo/info.xml | head -n1)"
find lib appinfo templates -name '*.php' -print0 | xargs -0 -n1 php -l >/dev/null
for f in js/*.js; do node --check "$f"; done
xmllint --noout appinfo/info.xml
xmllint --noout --schema bin/info.xsd appinfo/info.xml
python3 - <<'PY'
import re,sys
s=open('appinfo/info.xml',encoding='utf-8').read()
bad=[(len(m.group(2)),m.group(1).strip() or 'en') for m in re.finditer(r'<summary([^>]*)>(.*?)</summary>',s,re.S) if len(m.group(2))>128]
if bad: sys.exit('info.xml summary too long (max 128): %s' % bad)
PY

STAGE="$(mktemp -d)"; trap 'rm -rf "$STAGE"' EXIT
DEST="$STAGE/kommando"; mkdir -p "$DEST" "$OUT"
for item in appinfo lib js css img templates l10n docs LICENSE README.md CHANGELOG.md; do [ -e "$item" ] && cp -R "$item" "$DEST/"; done
find "$DEST" -name '.DS_Store' -delete
REPO_URL="https://github.com/Mikweb2025-design/kommando"
PATTERN='kommandotest'
LEAK=0
while IFS= read -r -d '' f; do
	if LC_ALL=C sed -e "s#$REPO_URL##g" "$f" | grep -qiaE "$PATTERN"; then echo "forbidden reference in: $f" >&2; LEAK=1; fi
done < <(find "$DEST" -type f -print0)
[ "$LEAK" = 0 ] || exit 1
TGZ="$OUT/kommando-$VERSION.tar.gz"
COPYFILE_DISABLE=1 tar --no-xattrs --no-mac-metadata -czf "$TGZ" -C "$STAGE" kommando 2>/dev/null || COPYFILE_DISABLE=1 tar -czf "$TGZ" -C "$STAGE" kommando
echo "$TGZ"
