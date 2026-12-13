#!/usr/bin/env bash
# M0: deja el repositorio y el equipo en el estado deseado. Idempotente (C10):
# si todo ya está como debe, no cambia nada y lo deja escrito en el registro.
# Uso: scripts/m0/preparar.sh
# shellcheck source=scripts/m0/lib.sh
source "$(dirname "$0")/lib.sh"
registro_iniciar preparar
CAMBIOS=0
cambio() { printf '  CAMBIADO   %s\n' "$*"; CAMBIOS=$((CAMBIOS + 1)); }

exigir_token

seccion "Token de GitHub (ADR-039)"
gh_api GET "/repos/$ORG/$REPO"
if [[ "$HTTP" != 200 ]]; then
  fallo "el token no alcanza $ORG/$REPO (HTTP $HTTP: $(mensaje_api)). ¿Existe el repositorio y el token lo incluye?"
  registro_cerrar; exit 1
fi
ok "alcanza $ORG/$REPO"
VISIBILIDAD="$(jq -r .visibility "$TMP/cuerpo")"
if [[ "$VISIBILIDAD" == public ]]; then ok "el repositorio es público (ADR-029)"
else fallo "el repositorio es $VISIBILIDAD; debe ser público (ADR-029). No se cambia desde aquí"; registro_cerrar; exit 1; fi

seccion "Rama principal"
gh_api GET "/repos/$ORG/$REPO/branches/$RAMA"
if [[ "$HTTP" == 200 ]]; then
  ok "$RAMA ya existe en GitHub"
else
  # Repositorio vacío: se sube el primer commit (solo el README), antes de proteger la rama.
  RAIZ_COMMIT="$(git -C "$RAIZ" rev-list --max-parents=0 HEAD)"
  git_fabrica -C "$RAIZ" push "$URL_REMOTO" "$RAIZ_COMMIT:refs/heads/$RAMA"
  cambio "$RAMA creada con el commit inicial ${RAIZ_COMMIT:0:7}"
fi

seccion "Búsqueda de secretos y bloqueo de subidas con secretos"
gh_api GET "/repos/$ORG/$REPO"
SS="$(jq -r '.security_and_analysis.secret_scanning.status // "desconocido"' "$TMP/cuerpo")"
PP="$(jq -r '.security_and_analysis.secret_scanning_push_protection.status // "desconocido"' "$TMP/cuerpo")"
if [[ "$SS" == enabled && "$PP" == enabled ]]; then
  ok "ya activadas"
else
  gh_api PATCH "/repos/$ORG/$REPO" '{"security_and_analysis":{"secret_scanning":{"status":"enabled"},"secret_scanning_push_protection":{"status":"enabled"}}}'
  if [[ "$HTTP" == 200 ]]; then cambio "activadas (antes: búsqueda $SS, bloqueo $PP)"
  else fallo "no se pudieron activar (HTTP $HTTP: $(mensaje_api))"; fi
fi

seccion "Permisos del GITHUB_TOKEN de Actions (ADR-043)"
gh_api GET "/repos/$ORG/$REPO/actions/permissions/workflow"
if [[ "$HTTP" == 200 ]] && jq -e '.default_workflow_permissions == "read" and .can_approve_pull_request_reviews == false' "$TMP/cuerpo" >/dev/null; then
  ok "ya en solo lectura y sin poder aprobar PR"
else
  gh_api PUT "/repos/$ORG/$REPO/actions/permissions/workflow" '{"default_workflow_permissions":"read","can_approve_pull_request_reviews":false}'
  if [[ "$HTTP" == 204 ]]; then cambio "solo lectura y sin poder aprobar PR"
  else fallo "no se pudo fijar (HTTP $HTTP: $(mensaje_api))"; fi
fi

seccion "Protección de $RAMA (conjunto de reglas)"
buscar_regla || { fallo "no se pudieron leer los conjuntos de reglas (HTTP $HTTP: $(mensaje_api))"; registro_cerrar; exit 1; }
DESEADA="$(regla_deseada)"
if [[ -z "$REGLA_ID" ]]; then
  gh_api POST "/repos/$ORG/$REPO/rulesets" "$DESEADA"
  if [[ "$HTTP" == 201 ]]; then cambio "creado el conjunto de reglas (id $(jq -r .id "$TMP/cuerpo"))"
  else fallo "no se pudo crear (HTTP $HTTP: $(mensaje_api))"; fi
else
  gh_api GET "/repos/$ORG/$REPO/rulesets/$REGLA_ID"
  if coincide_regla "$(cuerpo)"; then
    ok "ya está como debe (id $REGLA_ID)"
  else
    gh_api PUT "/repos/$ORG/$REPO/rulesets/$REGLA_ID" "$DESEADA"
    if [[ "$HTTP" == 200 ]]; then cambio "actualizado al estado deseado (id $REGLA_ID)"
    else fallo "no se pudo actualizar (HTTP $HTTP: $(mensaje_api))"; fi
  fi
fi

seccion "Secretos de Actions"
while IFS=$'\t' read -r NOMBRE SERVICIO_CFG; do
  SERVICIO="$(cfg ".llavero.$SERVICIO_CFG")"
  gh_api GET "/repos/$ORG/$REPO/actions/secrets/$NOMBRE"
  if [[ "$HTTP" == 200 ]]; then
    ok "$NOMBRE ya existe (no se vuelve a escribir: GitHub no deja leer su valor para compararlo)"
  elif ! hay_clave "$SERVICIO"; then
    pendiente "$NOMBRE: falta la clave en el Llavero (servicio $SERVICIO)"
  else
    # gh cifra el secreto con la clave pública del repositorio. Se usa con un directorio
    # de configuración vacío y el token de la fábrica: nunca con la sesión de gh del equipo.
    if clave "$SERVICIO" | GH_CONFIG_DIR="$TMP/gh" GH_TOKEN="$(clave "$LLAVERO_GH")" \
        gh secret set "$NOMBRE" --repo "$ORG/$REPO" >/dev/null; then
      cambio "$NOMBRE creado desde el Llavero"
    else
      fallo "$NOMBRE no se pudo crear"
    fi
  fi
done < <(jq -r '.secretos_actions | to_entries[] | [.key, .value] | @tsv' "$CONFIG")

seccion "Resumen de la preparación"
if [[ "$CAMBIOS" -eq 0 ]]; then info "sin cambios: todo estaba ya en el estado deseado (C10)"
else info "cambios aplicados: $CAMBIOS"; fi
registro_cerrar
