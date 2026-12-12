#!/usr/bin/env bash
# Builds, packs and installs the app into a Nextcloud AIO container over ssh.
# Usage: bin/deploy.sh user@host [container]
set -euo pipefail
cd "$(dirname "$0")/.."
HOST="${1:?ssh target}"; C="${2:-nextcloud-aio-nextcloud}"
# Bump the patch version so the Nextcloud cache-buster (?v=) changes and
# browsers actually load the new assets after every deploy.
if [ "${SKIP_BUMP:-0}" != "1" ]; then
	python3 - <<'PY'
import re, pathlib
info = pathlib.Path('appinfo/info.xml')
text = info.read_text()
m = re.search(r'<version>(\d+)\.(\d+)\.(\d+)</version>', text)
new = f'{m.group(1)}.{m.group(2)}.{int(m.group(3)) + 1}'
info.write_text(text.replace(m.group(0), f'<version>{new}</version>'))
pkg = pathlib.Path('package.json')
pkg.write_text(re.sub(r'"version": "\d+\.\d+\.\d+"', f'"version": "{new}"', pkg.read_text()))
print(new)
PY
fi
npm run build >/dev/null
TGZ="$(bin/pack.sh | tail -n1)"
scp -q "$TGZ" "$HOST:/root/kommando-app.tgz"
ssh "$HOST" "set -e; docker cp /root/kommando-app.tgz $C:/tmp/kommando-app.tgz; rm -f /root/kommando-app.tgz
docker exec $C sh -c 'cd /var/www/html/custom_apps && rm -rf kommando && tar xzf /tmp/kommando-app.tgz && chown -R www-data:www-data kommando && rm /tmp/kommando-app.tgz'
if docker exec -u www-data $C php occ status --output=json | grep -q '\"needsDbUpgrade\":true'; then docker exec -u www-data $C php occ upgrade >/dev/null 2>&1 || true; fi
docker exec -u www-data $C php occ app:update kommando >/dev/null 2>&1 || true
docker exec -u www-data $C php occ app:enable kommando 2>&1 | tail -2
docker exec -u www-data $C php occ app:list | grep -E '^  - kommando'
docker exec -u www-data $C php occ maintenance:mode --off >/dev/null 2>&1 || true"
