#!/usr/bin/env bash
# M0: brings the repository to its desired state. Idempotent (C10): if everything is
# already as it should be, it changes nothing and says so in the log.
# Usage: scripts/m0/prepare.sh
# shellcheck source=scripts/m0/lib.sh
source "$(dirname "$0")/lib.sh"
log_start prepare
CHANGES=0
changed() { printf '  CAMBIADO   %s\n' "$*"; CHANGES=$((CHANGES + 1)); }

require_token

section "Token de GitHub (ADR-039)"
gh_api GET "/repos/$ORG/$REPO"
if [[ "$HTTP" != 200 ]]; then
  fail "el token no alcanza $ORG/$REPO (HTTP $HTTP: $(api_message)). ¿Existe el repositorio y el token lo incluye?"
  log_end; exit 1
fi
ok "alcanza $ORG/$REPO"
VISIBILITY="$(jq -r .visibility "$TMP/body")"
if [[ "$VISIBILITY" == public ]]; then ok "el repositorio es público (ADR-029)"
else fail "el repositorio es $VISIBILITY; debe ser público (ADR-029). No se cambia desde aquí"; log_end; exit 1; fi

section "Rama principal"
gh_api GET "/repos/$ORG/$REPO/branches/$BRANCH"
if [[ "$HTTP" == 200 ]]; then
  ok "$BRANCH ya existe en GitHub"
else
  # Empty repository: push the first commit (only the README) before protecting the branch.
  ROOT_COMMIT="$(git -C "$ROOT" rev-list --max-parents=0 HEAD)"
  git_fabrica -C "$ROOT" push "$REMOTE_URL" "$ROOT_COMMIT:refs/heads/$BRANCH"
  changed "$BRANCH creada con el commit inicial ${ROOT_COMMIT:0:7}"
fi

section "Búsqueda de secretos y bloqueo de subidas con secretos"
gh_api GET "/repos/$ORG/$REPO"
SS="$(jq -r '.security_and_analysis.secret_scanning.status // "desconocido"' "$TMP/body")"
PP="$(jq -r '.security_and_analysis.secret_scanning_push_protection.status // "desconocido"' "$TMP/body")"
if [[ "$SS" == enabled && "$PP" == enabled ]]; then
  ok "ya activadas"
else
  gh_api PATCH "/repos/$ORG/$REPO" '{"security_and_analysis":{"secret_scanning":{"status":"enabled"},"secret_scanning_push_protection":{"status":"enabled"}}}'
  if [[ "$HTTP" == 200 ]]; then changed "activadas (antes: búsqueda $SS, bloqueo $PP)"
  else fail "no se pudieron activar (HTTP $HTTP: $(api_message))"; fi
fi

section "Grafo de dependencias y alertas de Dependabot (ADR-059)"
# GitHub documents this endpoint as enabling both the alerts and the dependency graph,
# which the dependencies check needs. Dependabot security updates stay off.
gh_api GET "/repos/$ORG/$REPO/vulnerability-alerts"
if [[ "$HTTP" == 204 ]]; then
  ok "ya activados"
else
  gh_api PUT "/repos/$ORG/$REPO/vulnerability-alerts"
  if [[ "$HTTP" == 204 ]]; then changed "activados"
  else fail "no se pudieron activar (HTTP $HTTP: $(api_message))"; fi
fi

section "Permisos del GITHUB_TOKEN de Actions (ADR-043)"
gh_api GET "/repos/$ORG/$REPO/actions/permissions/workflow"
if [[ "$HTTP" == 200 ]] && jq -e '.default_workflow_permissions == "read" and .can_approve_pull_request_reviews == false' "$TMP/body" >/dev/null; then
  ok "ya en solo lectura y sin poder aprobar PR"
else
  gh_api PUT "/repos/$ORG/$REPO/actions/permissions/workflow" '{"default_workflow_permissions":"read","can_approve_pull_request_reviews":false}'
  if [[ "$HTTP" == 204 ]]; then changed "solo lectura y sin poder aprobar PR"
  else fail "no se pudo fijar (HTTP $HTTP: $(api_message))"; fi
fi

section "Protección de $BRANCH (conjunto de reglas)"
info "checks obligatorios: $(required_checks | paste -sd ' ' -)"
find_ruleset || { fail "no se pudieron leer los conjuntos de reglas (HTTP $HTTP: $(api_message))"; log_end; exit 1; }
DESIRED="$(desired_ruleset)"
if [[ -z "$RULESET_ID" ]]; then
  gh_api POST "/repos/$ORG/$REPO/rulesets" "$DESIRED"
  if [[ "$HTTP" == 201 ]]; then changed "creado el conjunto de reglas (id $(jq -r .id "$TMP/body"))"
  else fail "no se pudo crear (HTTP $HTTP: $(api_message))"; fi
else
  gh_api GET "/repos/$ORG/$REPO/rulesets/$RULESET_ID"
  if ruleset_matches "$(body)"; then
    ok "ya está como debe (id $RULESET_ID)"
  else
    gh_api PUT "/repos/$ORG/$REPO/rulesets/$RULESET_ID" "$DESIRED"
    if [[ "$HTTP" == 200 ]]; then changed "actualizado al estado deseado (id $RULESET_ID)"
    else fail "no se pudo actualizar (HTTP $HTTP: $(api_message))"; fi
  fi
fi

section "Secretos de Actions"
while IFS=$'\t' read -r NAME SERVICE_KEY; do
  SERVICE="$(cfg ".keychain.$SERVICE_KEY")"
  gh_api GET "/repos/$ORG/$REPO/actions/secrets/$NAME"
  if [[ "$HTTP" == 200 ]]; then
    ok "$NAME ya existe (no se vuelve a escribir: GitHub no deja leer su valor para compararlo)"
  elif ! has_key "$SERVICE"; then
    pending "$NAME: falta la clave en el Llavero (servicio $SERVICE)"
  else
    # gh encrypts the secret with the repository's public key. It runs with an empty
    # config directory and the factory token: never with the team's gh session.
    if keychain_get "$SERVICE" | GH_CONFIG_DIR="$TMP/gh" GH_TOKEN="$(keychain_get "$KEYCHAIN_GH")" \
        gh secret set "$NAME" --repo "$ORG/$REPO" >/dev/null; then
      changed "$NAME creado desde el Llavero"
    else
      fail "$NAME no se pudo crear"
    fi
  fi
done < <(jq -r '.actions_secrets | to_entries[] | [.key, .value] | @tsv' "$CONFIG")

section "Resumen de la preparación"
if [[ "$CHANGES" -eq 0 ]]; then info "sin cambios: todo estaba ya en el estado deseado (C10)"
else info "cambios aplicados: $CHANGES"; fi
log_end
