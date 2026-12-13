#!/usr/bin/env bash
# M0: comprueba lo local del MVP (ADR-037): PostgreSQL y Podman en el Mac.
# Con --arrancar, arranca lo que esté parado, sin dejarlo programado al iniciar sesión.
# Uso: scripts/m0/local.sh [--arrancar]
# shellcheck source=scripts/m0/lib.sh
source "$(dirname "$0")/lib.sh"
registro_iniciar local
ARRANCAR=0; [[ "${1:-}" == --arrancar ]] && ARRANCAR=1
PG="$(cfg .local.postgresql)"
IMAGEN="$(cfg .local.imagen_prueba_podman)"

seccion "Claves en el Llavero (ADR-041)"
verifica_o_pendiente "existe $LLAVERO_GH (no se muestra su valor)" "falta $LLAVERO_GH" hay_clave "$LLAVERO_GH"

seccion "PostgreSQL ($PG)"
if command -v pg_isready >/dev/null; then ok "instalado: $(postgres --version)"; else fallo "no instalado"; fi
if ! pg_isready -q 2>/dev/null && (( ARRANCAR )); then
  # «run» arranca el servicio sin registrarlo para el inicio de sesión.
  brew services run "$PG" >/dev/null && info "arrancado con brew services run" && sleep 3
fi
if pg_isready -q 2>/dev/null; then
  ok "acepta conexiones"
  VERSION="$(psql -X -At -d postgres -c 'show server_version' 2>/dev/null || true)"
  verifica "consulta de prueba: versión del servidor $VERSION" "no responde a una consulta" test -n "$VERSION"
  # Las copias por PR de M2 se harán con CREATE DATABASE ... TEMPLATE; aquí solo se prueba que se puede.
  BD="fabrica_m0_prueba_$$"
  if psql -X -q -d postgres -c "create database $BD" 2>/dev/null && psql -X -q -d postgres -c "drop database $BD" 2>/dev/null; then
    ok "puede crear y borrar bases de datos (necesario para las copias por PR de M2)"
  else
    fallo "no puede crear bases de datos"
  fi
else
  pendiente "parado (ejecutar con --arrancar)"
fi

seccion "Podman"
if command -v podman >/dev/null; then ok "instalado: $(podman --version)"; else fallo "no instalado"; registro_cerrar; exit 1; fi
MAQUINA="$(podman machine list --format '{{.Name}}\t{{.Running}}\t{{.Memory}}\t{{.CPUs}}' 2>/dev/null | head -1)"
if [[ -z "$MAQUINA" ]]; then
  fallo "no hay máquina de Podman (podman machine init)"
else
  IFS=$'\t' read -r NOMBRE EN_MARCHA MEMORIA CPUS <<<"$MAQUINA"
  info "máquina ${NOMBRE%\*}: memoria $MEMORIA, $CPUS CPU"
  if [[ "$EN_MARCHA" != true ]] && (( ARRANCAR )); then
    podman machine start "${NOMBRE%\*}" >/dev/null 2>&1 && info "máquina arrancada"
  fi
  if podman info >/dev/null 2>&1; then
    ok "la máquina responde"
    if podman run --rm --network none "$IMAGEN" sh -c 'test ! -e /Users' >/dev/null 2>&1; then
      ok "ejecuta un contenedor sin red y sin ver las carpetas del Mac (prueba mínima; el aislamiento completo es de M2)"
    else
      fallo "no ejecuta el contenedor de prueba, o el contenedor ve /Users"
    fi
  else
    pendiente "la máquina está parada (ejecutar con --arrancar)"
  fi
fi

registro_cerrar
