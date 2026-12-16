#!/usr/bin/env bash
# M2: installs the launchd agent that runs the preview poller (ADR-057, ADR-071) from a
# clone of main, never from the working copy. Idempotent (C10): if the clone and the agent
# are already as they should be, it changes nothing and says so in its log.
#   - Clone of main in ~/Code/fabrica/preview-runner (public repository, no credentials).
#   - ~/Library/LaunchAgents/<label>.plist with Node 24, FABRICA_PREVIEW_RUNNER=1 and
#     KeepAlive: when main moves, the poller updates the clone and exits, and launchd
#     restarts it with the merged code.
# Run it after the pull request with the poller is merged, and after scripts/preview/setup.sh.
# Usage: scripts/preview/install-agent.sh [--uninstall]
# shellcheck source=scripts/m0/lib.sh
source "$(dirname "$0")/../m0/lib.sh"
LOGS_STAGE="M2"
mkdir -p "$LOGS/$LOGS_STAGE"
LOG="$LOGS/$LOGS_STAGE/$(date -u +%Y%m%dT%H%M%SZ)-preview-agent.log"
exec > >(tee -a "$LOG") 2>&1
printf 'Registro: %s\nFecha (UTC): %s\n' "$LOG" "$(date -u +%FT%TZ)"
CHANGES=0
changed() { printf '  CAMBIADO   %s\n' "$*"; CHANGES=$((CHANGES + 1)); }

LABEL="com.fabrica.preview"
RUNNER="${FABRICA_PREVIEW_RUNNER_DIR:-$HOME/Code/fabrica/preview-runner}"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
AGENT_LOG="$HOME/Library/Logs/fabrica-preview.log"
DOMAIN="gui/$(id -u)"
MAIN="$(cfg .main_branch)"
TOKEN_SERVICE="$(cfg .preview.keychain_token)"
loaded() { launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; }

finish() {
  section "Resultado"
  printf '  Cambios: %s · Fallos: %s · Pendientes: %s\n' "$CHANGES" "$FAILURES" "$PENDING"
  [[ $CHANGES -eq 0 && $FAILURES -eq 0 ]] && printf '  Sin cambios: todo estaba como debía.\n'
  exit $((FAILURES > 0 ? 1 : 0))
}

if [[ "${1:-}" == "--uninstall" ]]; then
  section "Desinstalación"
  if loaded; then launchctl bootout "$DOMAIN/$LABEL"; changed "agente parado"; else ok "el agente no estaba cargado"; fi
  if [[ -f "$PLIST" ]]; then rm "$PLIST"; changed "borrado $PLIST"; else ok "no había plist"; fi
  info "el clon $RUNNER y los entornos se conservan"
  finish
fi

section "Requisitos"
NODE="$(command -v node || true)"
if [[ -n "$NODE" && "$("$NODE" -p 'process.versions.node.split(".")[0]')" -ge 24 ]]; then ok "Node $("$NODE" --version) en $NODE"
else fail "hace falta Node 24 o posterior en el PATH"; finish; fi
PODMAN="$(command -v podman || true)"
check "Podman en $PODMAN" "Podman no está en el PATH" test -n "$PODMAN"
PSQL_DIR="$(brew --prefix postgresql@18 2>/dev/null)/bin"
check "PostgreSQL 18 en $PSQL_DIR" "falta PostgreSQL 18 de Homebrew" test -x "$PSQL_DIR/psql"
check_or_pending "token del sondeo ($TOKEN_SERVICE) en el Llavero" \
  "falta el token del sondeo: créalo y guárdalo como indica el README (ADR-063)" has_key "$TOKEN_SERVICE"

section "Clon de main en $RUNNER (ADR-071)"
if [[ ! -d "$RUNNER/.git" ]]; then
  mkdir -p "$(dirname "$RUNNER")"
  git -c credential.helper= clone -q --branch "$MAIN" "$REMOTE_URL" "$RUNNER"
  changed "clonado $REMOTE_URL"
else
  ok "existe"
fi
git_runner() { git -c credential.helper= -C "$RUNNER" "$@"; }
check "su origen es $REMOTE_URL" "su origen es $(git_runner remote get-url origin)" \
  test "$(git_runner remote get-url origin)" == "$REMOTE_URL"
check "está en la rama $MAIN" "está en otra rama" test "$(git_runner branch --show-current)" == "$MAIN"
check "sin cambios locales" "tiene cambios locales: el clon solo lo toca el sondeo" \
  test -z "$(git_runner status --porcelain)"
git_runner fetch -q origin "$MAIN"
if [[ "$(git_runner rev-parse HEAD)" != "$(git_runner rev-parse "origin/$MAIN")" ]]; then
  git_runner merge -q --ff-only "origin/$MAIN"
  changed "actualizado a $(git_runner rev-parse --short HEAD)"
else
  ok "al día con origin/$MAIN ($(git_runner rev-parse --short HEAD))"
fi
check "main ya contiene el sondeo (preview/main.ts)" \
  "main aún no contiene el sondeo: instala el agente después de fusionar su PR" test -f "$RUNNER/preview/main.ts"
[[ $FAILURES -gt 0 || $PENDING -gt 0 ]] && finish

section "Agente de launchd ($LABEL)"
DESIRED="$(mktemp)"
cat >"$DESIRED" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$NODE</string><string>$RUNNER/preview/main.ts</string></array>
  <key>WorkingDirectory</key><string>$RUNNER</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$(dirname "$NODE"):$(dirname "$PODMAN"):$PSQL_DIR:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>FABRICA_PREVIEW_RUNNER</key><string>1</string>
    <key>FABRICA_REGISTROS</key><string>$LOGS</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$AGENT_LOG</string>
  <key>StandardErrorPath</key><string>$AGENT_LOG</string>
</dict>
</plist>
PLIST
plutil -lint -s "$DESIRED" || { fail "el plist generado no es válido"; finish; }
if [[ -f "$PLIST" ]] && cmp -s "$DESIRED" "$PLIST"; then
  ok "plist al día en $PLIST"
  rm "$DESIRED"
else
  mkdir -p "$(dirname "$PLIST")"
  mv "$DESIRED" "$PLIST"
  changed "plist escrito en $PLIST"
  if loaded; then launchctl bootout "$DOMAIN/$LABEL"; fi
fi
if loaded; then ok "cargado"; else launchctl bootstrap "$DOMAIN" "$PLIST"; changed "cargado y arrancado"; fi
sleep 2
check "en marcha (pid $(launchctl print "$DOMAIN/$LABEL" 2>/dev/null | awk '/^\tpid =/ {print $3}'))" \
  "no está en marcha: mira $AGENT_LOG" bash -c "launchctl print '$DOMAIN/$LABEL' | grep -q 'state = running'"
info "salida del sondeo: $AGENT_LOG"
finish
