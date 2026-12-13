#!/usr/bin/env bash
# Funciones comunes de los scripts de M0.
# Reglas: las claves se leen del Llavero de macOS (ADR-041) y nunca se muestran,
# no se escriben en archivos ni se pasan como argumentos de la línea de comandos.
# No se usa la sesión de gh del equipo (regla 8 de la fábrica).
# Las variables que aquí parecen sin uso las usan los scripts que cargan este archivo.
# shellcheck disable=SC2034
set -euo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CONFIG="$RAIZ/fabrica.config.json"
API="https://api.github.com"

cfg() { jq -er "$1" "$CONFIG"; }

ORG="$(cfg .organizacion)"
REPO="$(cfg .repositorio)"
RAMA="$(cfg .rama_principal)"
CUENTA_LLAVERO="$(cfg .llavero.cuenta)"
LLAVERO_GH="$(cfg .llavero.token_github)"
REGISTROS="${FABRICA_REGISTROS:-$HOME/software-factory/registros}"

TMP="$(mktemp -d)"
trap 'ESTADO_SALIDA=$?; rm -rf "$TMP"; exit "$ESTADO_SALIDA"' EXIT

FALLOS=0
PENDIENTES=0
ok()        { printf '  OK         %s\n' "$*"; }
fallo()     { printf '  FALLO      %s\n' "$*"; FALLOS=$((FALLOS + 1)); }
pendiente() { printf '  PENDIENTE  %s\n' "$*"; PENDIENTES=$((PENDIENTES + 1)); }
info()      { printf '  ·          %s\n' "$*"; }

# verifica «texto si se cumple» «texto si no» orden [argumentos...]
verifica() {
  local si="$1" no="$2"; shift 2
  if "$@" >/dev/null 2>&1; then ok "$si"; else fallo "$no"; fi
}
verifica_o_pendiente() {
  local si="$1" no="$2"; shift 2
  if "$@" >/dev/null 2>&1; then ok "$si"; else pendiente "$no"; fi
}
seccion()   { printf '\n== %s\n' "$*"; }

# Copia toda la salida a un registro con fecha (la evidencia la genera el script).
registro_iniciar() {
  mkdir -p "$REGISTROS/M0"
  REGISTRO="$REGISTROS/M0/$(date -u +%Y%m%dT%H%M%SZ)-$1.log"
  exec > >(tee -a "$REGISTRO") 2>&1
  printf 'Registro: %s\nFecha (UTC): %s\nRepositorio: %s/%s\nCommit local: %s\n' \
    "$REGISTRO" "$(date -u +%FT%TZ)" "$ORG" "$REPO" "$(git -C "$RAIZ" rev-parse --short HEAD 2>/dev/null || echo '-')"
}

registro_cerrar() {
  seccion "Resultado"
  printf '  Fallos: %s · Pendientes: %s\n' "$FALLOS" "$PENDIENTES"
  [[ "$FALLOS" -eq 0 ]]
}

# Lee una clave del Llavero. Solo la entrega por la salida estándar a quien la llama.
clave() {
  security find-generic-password -a "$CUENTA_LLAVERO" -s "$1" -w 2>/dev/null
}

hay_clave() { clave "$1" >/dev/null; }

exigir_token() {
  if ! hay_clave "$LLAVERO_GH"; then
    printf 'Falta el token de GitHub en el Llavero (servicio %s). Ver README.\n' "$LLAVERO_GH" >&2
    exit 2
  fi
}

# gh_api MÉTODO RUTA [JSON]
# Deja el cuerpo en $TMP/cuerpo, las cabeceras en $TMP/cabeceras y el código en $HTTP.
# El token va en una cabecera leída de un descriptor (no aparece en la lista de procesos).
gh_api() {
  local metodo="$1" ruta="$2" datos="${3:-}"
  local args=(-sS -X "$metodo" -o "$TMP/cuerpo" -D "$TMP/cabeceras" -w '%{http_code}'
    -H 'Accept: application/vnd.github+json' -H 'X-GitHub-Api-Version: 2022-11-28')
  if [[ -n "$datos" ]]; then
    HTTP="$(curl "${args[@]}" -H 'Content-Type: application/json' --data-binary @- \
      -H @<(printf 'Authorization: Bearer %s\n' "$(clave "$LLAVERO_GH")") "$API$ruta" <<<"$datos")"
  else
    HTTP="$(curl "${args[@]}" \
      -H @<(printf 'Authorization: Bearer %s\n' "$(clave "$LLAVERO_GH")") "$API$ruta")"
  fi
}

cuerpo() { cat "$TMP/cuerpo"; }
mensaje_api() { jq -r '.message // empty' "$TMP/cuerpo" 2>/dev/null || true; }

# git con un ayudante de credenciales propio que lee el token del Llavero.
# credential.helper= vacía la lista, así no se usan ni se guardan credenciales del equipo.
git_fabrica() {
  git -c credential.helper= \
    -c "credential.helper=!f() { test \"\$1\" = get || exit 0; echo username=x-access-token; printf 'password=%s\\n' \"\$(security find-generic-password -a $CUENTA_LLAVERO -s $LLAVERO_GH -w)\"; }; f" \
    "$@"
}

URL_REMOTO="https://github.com/$ORG/$REPO.git"

# Estado deseado del conjunto de reglas de main, a partir de la configuración.
regla_deseada() {
  jq -n \
    --arg nombre "$(cfg .proteccion.nombre_regla)" \
    --argjson aprob "$(cfg .proteccion.aprobaciones_requeridas)" \
    --arg check "$(cfg .proteccion.check_ci)" \
    --argjson app "$(cfg .proteccion.app_check_ci)" '{
    name: $nombre,
    target: "branch",
    enforcement: "active",
    bypass_actors: [],
    conditions: { ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] } },
    rules: ([
      { type: "deletion" },
      { type: "non_fast_forward" },
      { type: "pull_request", parameters: {
          required_approving_review_count: $aprob,
          dismiss_stale_reviews_on_push: true,
          require_code_owner_review: false,
          require_last_push_approval: false,
          required_review_thread_resolution: false } },
      { type: "required_status_checks", parameters: {
          strict_required_status_checks_policy: false,
          do_not_enforce_on_create: false,
          required_status_checks: [ { context: $check, integration_id: $app } ] } }
    ] | sort_by(.type))
  }'
}

# ¿Contiene REAL todo lo de DESEADO, con los mismos valores? (sin comparar subcadenas)
# Las variables $deseado y $real son de jq, no del shell.
# shellcheck disable=SC2016
JQ_SUBCONJUNTO='
def sub($a; $b):
  if ($a|type) == "object" then
    ($b|type) == "object" and all($a|keys[]; . as $k | ($b|has($k)) and sub($a[$k]; $b[$k]))
  elif ($a|type) == "array" then
    ($b|type) == "array" and ($a|length) == ($b|length) and all(range(0; $a|length); sub($a[.]; $b[.]))
  else $a == $b end;
sub($deseado; $real | .rules |= sort_by(.type))'

coincide_regla() { # $1 = JSON real del conjunto de reglas
  jq -n --argjson deseado "$(regla_deseada)" --argjson real "$1" "$JQ_SUBCONJUNTO" | grep -qx true
}

# Busca el conjunto de reglas por nombre. Deja el id en $REGLA_ID (vacío si no existe).
buscar_regla() {
  local nombre; nombre="$(cfg .proteccion.nombre_regla)"
  gh_api GET "/repos/$ORG/$REPO/rulesets?includes_parents=false"
  [[ "$HTTP" == 200 ]] || { REGLA_ID=""; return 1; }
  REGLA_ID="$(jq -r --arg n "$nombre" '[.[] | select(.name == $n)][0].id // empty' "$TMP/cuerpo")"
}
