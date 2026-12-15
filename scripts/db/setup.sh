#!/usr/bin/env bash
# Leaves local PostgreSQL in the desired state for the portal (ADR-054, ADR-055).
# Idempotent: when everything is already in place it changes nothing and says so.
# Every run writes a dated log to $FABRICA_REGISTROS/M1/ (outside this repository).
# Usage: scripts/db/setup.sh [--allow-other-databases]
# shellcheck source=scripts/db/common.sh
source "$(dirname "$0")/common.sh"

ALLOW_OTHER_DATABASES=0
[[ "${1:-}" == --allow-other-databases ]] && ALLOW_OTHER_DATABASES=1

LOGS="${FABRICA_REGISTROS:-$HOME/software-factory/registros}"
mkdir -p "$LOGS/M1"
LOG_FILE="$LOGS/M1/$(date -u +%Y%m%dT%H%M%SZ)-db-setup.log"
exec > >(tee -a "$LOG_FILE") 2>&1
printf 'Registro: %s\nFecha (UTC): %s\nCommit local: %s\n' \
  "$LOG_FILE" "$(date -u +%FT%TZ)" "$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo '-')"

FAILURES=0
CHANGES=0
ok()      { printf '  OK         %s\n' "$*"; }
fail()    { printf '  FALLO      %s\n' "$*"; FAILURES=$((FAILURES + 1)); }
changed() { printf '  CAMBIADO   %s\n' "$*"; CHANGES=$((CHANGES + 1)); }
section() { printf '\n== %s\n' "$*"; }
finish() {
  section "Resultado"
  if [[ "$CHANGES" -eq 0 ]]; then printf '  Sin cambios: todo estaba ya en el estado deseado\n'
  else printf '  Cambios aplicados: %s\n' "$CHANGES"; fi
  printf '  Fallos: %s\n' "$FAILURES"
  [[ "$FAILURES" -eq 0 ]]
}

section "Servicio de PostgreSQL (ADR-054)"
[[ -x "$PG_BIN/psql" ]] || { fail "no está instalado $PG_FORMULA"; finish; exit 1; }
SERVICE_STATUS="$(brew services info "$PG_FORMULA" --json | jq -r '.[0].status // "none"')"
if [[ "$SERVICE_STATUS" == started ]]; then
  ok "servicio activo y programado al iniciar sesión"
else
  brew services start "$PG_FORMULA" >/dev/null
  changed "servicio activado al iniciar sesión (antes: $SERVICE_STATUS)"
fi
for _ in $(seq 1 20); do "$PG_BIN/pg_isready" -q -h /tmp && break; sleep 1; done
if "$PG_BIN/pg_isready" -q -h /tmp; then ok "acepta conexiones ($("$PG_BIN/postgres" --version))"
else fail "no responde"; finish; exit 1; fi

section "Otras bases de datos del equipo"
OTHER_DATABASES="$(psql_admin -At -c "select string_agg(datname, ', ' order by datname) from pg_database
  where datname not in ('postgres', 'template0', 'template1', 'fabrica_portal', 'fabrica_portal_test')")"
HBA_FILE="$(psql_admin -At -c 'show hba_file')"
if [[ -z "$OTHER_DATABASES" ]]; then
  ok "no hay otras bases de datos: nadie más depende de conectar por TCP sin contraseña"
elif grep -qE '^host[[:space:]].*[[:space:]]trust[[:space:]]*$' "$HBA_FILE" && (( ! ALLOW_OTHER_DATABASES )); then
  fail "hay otras bases de datos ($OTHER_DATABASES). Si algún proyecto conecta a ellas por TCP sin contraseña, dejará de poder. Revísalo y vuelve a ejecutar con --allow-other-databases"
  finish; exit 1
else
  ok "otras bases de datos ($OTHER_DATABASES), revisadas por el propietario"
fi

section "Contraseña del rol en el Llavero (ADR-041)"
if db_password >/dev/null; then
  ok "existe $KEYCHAIN_DB_SERVICE (no se muestra su valor)"
else
  # Generated here and handed to «security» through stdin, never as an argument.
  printf 'add-generic-password -a %s -s %s -w %s\n' "$KEYCHAIN_ACCOUNT" "$KEYCHAIN_DB_SERVICE" \
    "$(openssl rand -hex 32)" | security -i >/dev/null
  if db_password >/dev/null; then changed "contraseña aleatoria creada en el Llavero ($KEYCHAIN_DB_SERVICE)"
  else fail "no se pudo guardar la contraseña en el Llavero"; finish; exit 1; fi
fi

section "Rol $DB_ROLE (sin superusuario)"
ROLE_FLAGS="$(psql_admin -At -c "select rolsuper::text || rolcreaterole::text || rolcreatedb::text
  from pg_roles where rolname = '$DB_ROLE'")"
if [[ -z "$ROLE_FLAGS" ]]; then
  psql_admin -c "create role $DB_ROLE login nosuperuser nocreaterole nocreatedb"
  changed "rol creado"
elif [[ "$ROLE_FLAGS" == falsefalsefalse ]]; then
  ok "existe, sin superusuario ni permisos para crear roles o bases de datos"
else
  psql_admin -c "alter role $DB_ROLE nosuperuser nocreaterole nocreatedb"
  changed "permisos del rol reducidos"
fi

section "Bases de datos"
for DB in "${DB_NAMES[@]}"; do
  OWNER="$(psql_admin -At -c "select pg_get_userbyid(datdba) from pg_database where datname = '$DB'")"
  if [[ -z "$OWNER" ]]; then
    psql_admin -c "create database $DB owner $DB_ROLE"
    changed "$DB creada"
  elif [[ "$OWNER" == "$DB_ROLE" ]]; then
    ok "$DB existe y es de $DB_ROLE"
  else
    psql_admin -c "alter database $DB owner to $DB_ROLE"
    changed "$DB pasa a ser de $DB_ROLE (antes: $OWNER)"
  fi
  if [[ "$(psql_admin -At -c "select has_database_privilege('public', '$DB', 'connect')")" == t ]]; then
    psql_admin -c "revoke connect on database $DB from public"
    changed "$DB: otros roles ya no pueden conectar"
  else
    ok "$DB: solo conectan su dueño y los superusuarios"
  fi
done

section "Autenticación por TCP (pg_hba.conf)"
if grep -qE '^host[[:space:]].*[[:space:]]trust[[:space:]]*$' "$HBA_FILE"; then
  BACKUP="$HBA_FILE.$(date -u +%Y%m%dT%H%M%SZ).bak"
  cp -p "$HBA_FILE" "$BACKUP"
  sed -E -i '' 's/^(host[[:space:]].*[[:space:]])trust[[:space:]]*$/\1scram-sha-256/' "$HBA_FILE"
  psql_admin -At -c 'select pg_reload_conf()' >/dev/null
  changed "conexiones TCP con contraseña obligatoria (scram-sha-256); copia previa en $BACKUP"
else
  ok "ninguna línea TCP en trust"
fi
if grep -qE '^local[[:space:]]' "$HBA_FILE"; then ok "el socket local sigue en trust para el mantenimiento"; fi

section "Comprobaciones por TCP"
# The password goes to libpq through the environment of a single child process.
tcp_query() { # $1 = password ("" for none), $2 = database
  PGPASSWORD="$1" "$PG_BIN/psql" -X -At -w -h "$DB_HOST" -p "$DB_PORT" -U "$DB_ROLE" -d "$2" \
    -c 'select current_user' 2>/dev/null
}
for DB in "${DB_NAMES[@]}"; do
  if [[ "$(tcp_query "$(db_password)" "$DB")" == "$DB_ROLE" ]]; then
    ok "$DB_ROLE entra en $DB con la contraseña del Llavero"
  else
    # The role exists but its password does not match the Keychain: set it again through stdin.
    printf "alter role %s password '%s';\n" "$DB_ROLE" "$(db_password)" | psql_admin >/dev/null
    if [[ "$(tcp_query "$(db_password)" "$DB")" == "$DB_ROLE" ]]; then changed "contraseña del rol sincronizada con el Llavero"
    else fail "$DB_ROLE no puede entrar en $DB por TCP"; fi
  fi
done
if [[ -z "$(tcp_query "" "${DB_NAMES[0]}")" ]]; then ok "sin contraseña, PostgreSQL rechaza la conexión por TCP"
else fail "PostgreSQL acepta conexiones por TCP sin contraseña"; fi
if [[ -z "$(PGPASSWORD="" "$PG_BIN/psql" -X -At -w -h "$DB_HOST" -p "$DB_PORT" -d postgres -c 'select 1' 2>/dev/null)" ]]; then
  ok "el superusuario tampoco entra por TCP sin contraseña"
else
  fail "el superusuario entra por TCP sin contraseña"
fi

finish
