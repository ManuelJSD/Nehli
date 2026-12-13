#!/usr/bin/env bash
set -Eeuo pipefail

usage() {
    echo 'Uso: bash deploy-pi.sh [--stage-only] archivo.tar.gz commit-SHA' >&2
    exit 2
}

stage_only=false
if [[ ${1:-} == --stage-only ]]; then
    stage_only=true
    shift
fi
[[ $# == 2 && $2 =~ ^[a-f0-9]{40}$ ]] || usage
archive=$(realpath "$1")
revision=$2
backend=${NEHLI_BACKEND_DIR:-/media/HDD/Nehli-Back}
web=${NEHLI_WEB_ROOT:-/var/www/html/nehli}
release_root=${NEHLI_RELEASE_ROOT:-"$backend/.releases"}
process=${NEHLI_PM2_NAME:-Nehli-backend}
health_url=${NEHLI_HEALTH_URL:-http://127.0.0.1:3000/api/health/ready}
web_url=${NEHLI_WEB_URL:-http://127.0.0.1/nehli/}

expected=$(awk 'NR == 1 { print $1 }' "$archive.sha256")
[[ $expected =~ ^[a-f0-9]{64}$ ]]
printf '%s  %s\n' "$expected" "$archive" | sha256sum --check
if [[ $stage_only == false ]]; then
    [[ -d $backend && -r $backend/.env && -d $web && -w $(dirname "$web") ]] || {
        echo 'Comprueba la instalación existente y los permisos sobre el directorio padre del frontend.' >&2
        exit 1
    }
    pm2 describe "$process" >/dev/null
fi

mkdir -p "$release_root"
exec 9>"$release_root/deploy.lock"
flock -n 9 || { echo 'Ya hay un despliegue en curso.' >&2; exit 1; }
stage=$(mktemp -d "$release_root/stage.XXXXXXXX")
tar --no-same-owner --no-same-permissions -xzf "$archive" -C "$stage"
[[ $(<"$stage/REVISION") == "$revision" ]]
[[ -f $stage/web/index.html && -f $stage/backend/src/app.js ]]
if [[ $stage_only == false && $(stat -c %d "$stage") != "$(stat -c %d "$backend")" ]]; then
    echo 'La carpeta de versiones y el backend deben estar en el mismo volumen.' >&2
    exit 1
fi
(cd "$stage/backend" && npm ci --omit=dev --no-audit --no-fund)
node --check "$stage/backend/src/app.js"
if [[ $stage_only == true ]]; then
    printf 'Versión preparada sin activarla: %s (%s)\n' "$revision" "$stage"
    exit 0
fi

backup=$(mktemp -d "$release_root/previous.XXXXXXXX")
web_next=$(mktemp -d "${web}.next.XXXXXXXX")
web_previous="$web.previous.${backup##*.}"
cp -a "$stage/web/." "$web_next/"
chmod --reference="$web" "$web_next"
cp "$stage/REVISION" "$stage/backend/REVISION"
entries=(src node_modules package.json package-lock.json REVISION)
moved=()
installed=()
web_saved=false
web_active=false
backend_stopped=false
complete=false

rollback() {
    if [[ $complete == true ]]; then return; fi
    set +e
    if [[ $web_active == true ]]; then mv -T "$web" "$web_next"; fi
    if [[ $web_saved == true ]]; then mv -T "$web_previous" "$web"; fi
    if [[ $backend_stopped == true ]]; then
        pm2 stop "$process" >/dev/null
        for item in "${installed[@]}"; do mv "$backend/$item" "$stage/backend/$item"; done
        for item in "${moved[@]}"; do mv "$backup/$item" "$backend/$item"; done
        pm2 restart "$process" >/dev/null
    fi
    echo 'El despliegue falló. Se intentó restaurar la versión anterior.' >&2
}
trap rollback EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

backend_stopped=true
pm2 stop "$process" >/dev/null
for item in "${entries[@]}"; do
    if [[ -e $backend/$item ]]; then
        mv "$backend/$item" "$backup/$item"
        moved+=("$item")
    fi
    mv "$stage/backend/$item" "$backend/$item"
    installed+=("$item")
done
pm2 restart "$process" >/dev/null

ready=false
for attempt in {1..30}; do
    if curl --fail --silent --max-time 3 "$health_url" | node -e '
        const response = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
        if (response.status !== "ready" || response.mysql !== "up" || response.revision !== process.argv[1]) process.exit(1);
    ' "$revision" 2>/dev/null; then
        ready=true
        break
    fi
    sleep 1
done
[[ $ready == true ]] || { echo 'MySQL o la nueva versión no están listos.' >&2; exit 1; }

mv -T "$web" "$web_previous"
web_saved=true
mv -T "$web_next" "$web"
web_active=true
curl --fail --silent --max-time 10 "$web_url" -o "$stage/served-index.html"
cmp "$stage/web/index.html" "$stage/served-index.html"
complete=true
printf 'Versión activa: %s\nRespaldo backend: %s\nRespaldo frontend: %s\n' "$revision" "$backup" "$web_previous"
