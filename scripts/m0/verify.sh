#!/usr/bin/env bash
# M0 and M2: checks, without changing the configuration, that everything is as it should be,
# and tries what GitHub must reject:
#   C3: direct push, deleting the branch and merging before the CI finishes.
#   C4: one test pull request per required check, each breaking that check, must be blocked.
# The test branches and pull requests are closed and deleted at the end.
# Usage: scripts/m0/verify.sh
# shellcheck source=scripts/m0/lib.sh
source "$(dirname "$0")/lib.sh"
log_start verify
require_token
STAMP="$(date -u +%Y%m%d%H%M%S)"
APP="$(cfg .protection.checks_app_id)"

section "Token de GitHub (ADR-039)"
gh_api GET "/repos/$ORG/$REPO"
if [[ "$HTTP" == 200 ]]; then ok "alcanza $ORG/$REPO"; else fail "no alcanza $ORG/$REPO (HTTP $HTTP)"; log_end; exit 1; fi
check "tiene Administration en el repositorio" "no tiene Administration" jq -e '.permissions.admin == true' "$TMP/body"
EXPIRES="$(grep -i '^github-authentication-token-expiration:' "$TMP/headers" | cut -d' ' -f2- | tr -d '\r' || true)"
if [[ -n "$EXPIRES" ]]; then
  ok "caduca: $EXPIRES"
  # GitHub gives the date as "YYYY-MM-DD HH:MM:SS UTC".
  if END="$(TZ=UTC date -j -f '%Y-%m-%d %H:%M:%S' "${EXPIRES% UTC}" +%s 2>/dev/null)"; then
    DAYS="$(( (END - $(date +%s)) / 86400 ))"
    if (( DAYS < 7 )); then pending "quedan $DAYS días: renovar el token (README)"; else ok "quedan $DAYS días"; fi
  else
    fail "no se pudo interpretar la fecha de caducidad «${EXPIRES}»"
  fi
else
  fail "GitHub no informa de caducidad: el token debería caducar a los 30 días (ADR-039)"
fi
while read -r OTHER; do
  gh_api GET "/repos/$ORG/$OTHER"
  if [[ "$HTTP" == 404 ]]; then ok "no alcanza $ORG/$OTHER (como debe)"
  else fail "alcanza $ORG/$OTHER (HTTP $HTTP): el token tiene más alcance del decidido"; fi
done < <(jq -r '.repos_out_of_scope[]' "$CONFIG")

section "Configuración del repositorio"
gh_api GET "/repos/$ORG/$REPO"
check "público (ADR-029)" "no es público" test "$(jq -r .visibility "$TMP/body")" = public
check "búsqueda de secretos activada" "búsqueda de secretos no activada" \
  jq -e '.security_and_analysis.secret_scanning.status == "enabled"' "$TMP/body"
check "bloqueo de subidas con secretos activado" "bloqueo de subidas con secretos no activado" \
  jq -e '.security_and_analysis.secret_scanning_push_protection.status == "enabled"' "$TMP/body"
gh_api GET "/repos/$ORG/$REPO/vulnerability-alerts"
check "grafo de dependencias y alertas de Dependabot activados (ADR-059)" "grafo de dependencias o alertas desactivados" \
  test "$HTTP" = 204
gh_api GET "/repos/$ORG/$REPO/actions/permissions/workflow"
check "GITHUB_TOKEN de Actions: solo lectura, sin aprobar PR" "permisos del GITHUB_TOKEN distintos de los decididos" \
  jq -e '.default_workflow_permissions == "read" and .can_approve_pull_request_reviews == false' "$TMP/body"
while read -r NAME; do
  gh_api GET "/repos/$ORG/$REPO/actions/secrets/$NAME"
  check_or_pending "secreto $NAME presente" "secreto $NAME ausente" test "$HTTP" = 200
done < <(jq -r '.actions_secrets | keys[]' "$CONFIG")

section "Protección de $BRANCH"
find_ruleset || true
if [[ -z "$RULESET_ID" ]]; then fail "no existe el conjunto de reglas"; log_end; exit 1; fi
gh_api GET "/repos/$ORG/$REPO/rulesets/$RULESET_ID"
BEFORE="$(body)"
check "conjunto de reglas en el estado deseado (id $RULESET_ID)" "el conjunto de reglas no coincide con el deseado" ruleset_matches "$BEFORE"
gh_api GET "/repos/$ORG/$REPO/rules/branches/$BRANCH"
EFFECTIVE_RULES="$(jq -r '[.[].type] | sort | join(", ")' "$TMP/body")"
info "reglas que GitHub aplica hoy a $BRANCH: $EFFECTIVE_RULES"
cp "$TMP/body" "$TMP/effective-rules"
while read -r CHECK; do
  # $c and $a are jq variables, not shell ones.
  # shellcheck disable=SC2016
  check "check obligatorio «${CHECK}» con origen fijado en la app $APP (GitHub Actions)" \
    "el check «${CHECK}» no es obligatorio o no tiene el origen fijado" \
    jq -e --arg c "$CHECK" --argjson a "$APP" \
    '[.[] | select(.type == "required_status_checks") | .parameters.required_status_checks[] | select(.context == $c and .integration_id == $a)] | length == 1' \
    "$TMP/effective-rules"
done < <(required_checks)
# shellcheck disable=SC2016
check "el PR tiene que estar al día con $BRANCH antes de fusionarse (ADR-080)" \
  "no se exige que el PR esté al día con $BRANCH (ADR-080)" \
  jq -e --argjson s "$(cfg .protection.require_up_to_date)" \
  '[.[] | select(.type == "required_status_checks") | .parameters.strict_required_status_checks_policy] | all(. == $s) and length > 0' \
  "$TMP/effective-rules"

# --- C3: attempts GitHub must reject --------------------------------------------
WORK="$TMP/work"
git_fabrica clone -q --depth 5 "$REMOTE_URL" "$WORK"
git -C "$WORK" config user.name "fabrica-comprobacion"
git -C "$WORK" config user.email "fabrica-comprobacion@users.noreply.github.com"
MAIN_BEFORE="$(git -C "$WORK" rev-parse HEAD)"

section "C3a. Push directo a $BRANCH (debe rechazarse)"
git -C "$WORK" commit -q --allow-empty -m "Prueba C3a $STAMP: push directo (debe rechazarse)"
if OUTPUT="$(git_fabrica -C "$WORK" push origin "HEAD:refs/heads/$BRANCH" 2>&1)"; then
  fail "GitHub ACEPTÓ el push directo"
else
  ok "GitHub rechazó el push directo"; info "respuesta: $(grep -m2 -iE 'GH0|rule|protect|declined|rejected' <<<"$OUTPUT" | tr '\n' ' ')"
fi
git -C "$WORK" reset -q --hard "$MAIN_BEFORE"

section "C3b. Borrado de $BRANCH (debe rechazarse)"
if OUTPUT="$(git_fabrica -C "$WORK" push origin ":refs/heads/$BRANCH" 2>&1)"; then
  fail "GitHub ACEPTÓ borrar $BRANCH"
else
  ok "GitHub rechazó borrar $BRANCH"; info "respuesta: $(grep -m2 -iE 'GH0|rule|protect|declined|rejected|delete' <<<"$OUTPUT" | tr '\n' ' ')"
fi

# Opens a test pull request from a new branch. Leaves its number in $PR and its SHA in $SHA.
open_pr() { # $1 = branch, $2 = title
  git_fabrica -C "$WORK" push -q origin "HEAD:refs/heads/$1"
  SHA="$(git -C "$WORK" rev-parse HEAD)"
  gh_api POST "/repos/$ORG/$REPO/pulls" "$(jq -n --arg h "$1" --arg b "$BRANCH" --arg t "$2" \
    '{head: $h, base: $b, title: $t, body: "PR temporal de scripts/m0/verify.sh. Se cierra solo."}')"
  [[ "$HTTP" == 201 ]] || { fail "no se pudo abrir el PR de prueba (HTTP $HTTP: $(api_message))"; return 1; }
  PR="$(jq -r .number "$TMP/body")"; info "PR #$PR abierto desde $1 (${SHA:0:7})"
}

try_merge() { # $1 = PR, $2 = SHA. Must fail.
  gh_api PUT "/repos/$ORG/$REPO/pulls/$1/merge" "$(jq -n --arg s "$2" '{sha: $s, merge_method: "merge"}')"
  if [[ "$HTTP" == 200 ]]; then fail "GitHub FUSIONÓ el PR #$1"; return 1; fi
  if api_message | grep -qi 'status check'; then
    ok "GitHub rechazó la fusión del PR #$1 por los checks obligatorios (HTTP $HTTP: $(api_message | tr '\n' ' '))"
  else
    fail "GitHub rechazó la fusión del PR #$1, pero no por los checks obligatorios (HTTP $HTTP: $(api_message | tr '\n' ' '))"
  fi
}

# Waits for the CI run of a commit to finish. Leaves $CONCLUSION and $RUN_ID.
wait_ci() { # $1 = SHA, $2 = attempts of 10 s (default 90)
  local _
  CONCLUSION=""; RUN_ID=""
  for _ in $(seq 1 "${2:-90}"); do
    gh_api GET "/repos/$ORG/$REPO/actions/runs?head_sha=$1&event=pull_request"
    RUN_ID="$(jq -r '[.workflow_runs[] | select(.status == "completed")][0].id // empty' "$TMP/body")"
    CONCLUSION="$(jq -r '[.workflow_runs[] | select(.status == "completed")][0].conclusion // empty' "$TMP/body")"
    [[ -n "$CONCLUSION" ]] && return 0
    sleep 10
  done
  return 1
}

# Conclusion of each job (check) of a run, as "name=conclusion" lines.
job_conclusions() { # $1 = run id
  gh_api GET "/repos/$ORG/$REPO/actions/runs/$1/jobs?per_page=50"
  jq -r '.jobs[] | "\(.name)=\(.conclusion)"' "$TMP/body"
}

close_pr() { # $1 = PR, $2 = branch
  gh_api PATCH "/repos/$ORG/$REPO/pulls/$1" '{"state":"closed"}'
  gh_api DELETE "/repos/$ORG/$REPO/git/refs/heads/$2"
  info "PR #$1 cerrado y rama $2 borrada"
}

section "C3c. Fusión de un PR antes de que la CI termine (debe rechazarse)"
BRANCH_A="prueba-c3-sin-ci-$STAMP"
git -C "$WORK" checkout -q -b "$BRANCH_A" "$MAIN_BEFORE"
git -C "$WORK" commit -q --allow-empty -m "Prueba C3c $STAMP: fusión sin CI (debe rechazarse)"
if open_pr "$BRANCH_A" "Prueba C3c $STAMP: fusión sin CI"; then
  PR_A="$PR"; SHA_A="$SHA"
  try_merge "$PR_A" "$SHA_A" || true
  info "contraste: se espera la CI del mismo PR para ver que, en verde, GitHub sí lo admitiría"
  if wait_ci "$SHA_A" && [[ "$CONCLUSION" == success ]]; then
    sleep 5
    gh_api GET "/repos/$ORG/$REPO/pulls/$PR_A"
    STATE="$(jq -r .mergeable_state "$TMP/body")"
    if [[ "$STATE" == clean ]]; then ok "con los seis checks en verde, GitHub lo marca como fusionable (mergeable_state=clean); no se fusiona"
    else info "con la CI en verde, mergeable_state=$STATE"; fi
  else
    fail "la CI del PR de contraste no terminó en verde (conclusión: ${CONCLUSION:-sin terminar})"
  fi
  close_pr "$PR_A" "$BRANCH_A"
fi

# --- C4: one test pull request per required check -------------------------------
# Each change breaks its target check. Some also break others, and that is reported:
# next build type-checks (typecheck also fails build), and the test job builds the
# portal for the HTTP tests (build also fails test).
break_check() { # $1 = check; makes the change in $WORK
  case "$1" in
    ci)
      # Valid TypeScript that Biome's formatter rejects.
      printf 'export const c4Probe = {a:1};\n' > "$WORK/lib/c4-probe.ts" ;;
    typecheck)
      printf 'export const c4Probe: number = "c4";\n' > "$WORK/lib/c4-probe.ts" ;;
    build)
      # A client component that imports server-only: types and lint pass, the bundler fails.
      mkdir -p "$WORK/app/c4-probe"
      printf '"use client";\nimport "server-only";\n\nexport default function C4Probe() {\n  return <p>c4</p>;\n}\n' \
        > "$WORK/app/c4-probe/page.tsx" ;;
    test)
      printf 'import { expect, test } from "vitest";\n\ntest("C4 probe: fails on purpose", () => {\n  expect(1).toBe(2);\n});\n' \
        > "$WORK/tests/c4-probe.test.ts" ;;
    secrets)
      # A random made-up value that matches Gitleaks' generic rule. It is generated on each
      # run so that no literal in this script trips the secrets check of its own pull request.
      # GitHub push protection only blocks provider patterns, so the push goes through and
      # the check must catch it.
      printf 'Fake value for the C4 check of scripts/m0/verify.sh. Not a real credential.\napi_key = "%s"\n' \
        "$(openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c 32)" > "$WORK/c4-probe.txt" ;;
    dependencies)
      # lodash 4.17.20 has published advisories (fixed in 4.17.21).
      (cd "$WORK" && npm install --package-lock-only --ignore-scripts --no-audit --no-fund \
        --save-dev lodash@4.17.20 >/dev/null 2>&1) ;;
    *) return 1 ;;
  esac
}

section "C4. Un PR de prueba por check obligatorio, que falla en ese check (debe quedar bloqueado)"
declare -a C4_CHECKS=() C4_PRS=() C4_SHAS=() C4_BRANCHES=()
while read -r CHECK; do
  NEW_BRANCH="prueba-c4-$CHECK-$STAMP"
  git -C "$WORK" checkout -q -B "$NEW_BRANCH" "$MAIN_BEFORE"
  if ! break_check "$CHECK"; then fail "no hay prueba de C4 para el check «${CHECK}»"; continue; fi
  git -C "$WORK" add -A
  git -C "$WORK" commit -q -m "Prueba C4 $STAMP: rompe el check $CHECK (debe quedar bloqueado)"
  if open_pr "$NEW_BRANCH" "Prueba C4 $STAMP: check $CHECK en rojo"; then
    C4_CHECKS+=("$CHECK"); C4_PRS+=("$PR"); C4_SHAS+=("$SHA"); C4_BRANCHES+=("$NEW_BRANCH")
  fi
done < <(required_checks)

for i in "${!C4_CHECKS[@]}"; do
  CHECK="${C4_CHECKS[$i]}"; PR="${C4_PRS[$i]}"; SHA="${C4_SHAS[$i]}"
  info "— check $CHECK (PR #$PR)"
  if wait_ci "$SHA" 180; then
    JOBS="$(job_conclusions "$RUN_ID")"
    check "el check «${CHECK}» falló, como se buscaba" "el check «${CHECK}» terminó con «$(grep "^$CHECK=" <<<"$JOBS" | cut -d= -f2)»" \
      grep -qx "$CHECK=failure" <<<"$JOBS"
    ALSO="$(grep '=failure$' <<<"$JOBS" | cut -d= -f1 | grep -vx "$CHECK" | paste -sd ' ' - || true)"
    info "también fallaron: ${ALSO:-ninguno}"
  else
    fail "la CI del PR #$PR no terminó a tiempo"
  fi
  try_merge "$PR" "$SHA" || true
  close_pr "$PR" "${C4_BRANCHES[$i]}"
done

section "Nada cambió en la configuración ni en $BRANCH (C10)"
gh_api GET "/repos/$ORG/$REPO/rulesets/$RULESET_ID"
if [[ "$(jq -S 'del(._links)' <<<"$BEFORE")" == "$(jq -S 'del(._links)' "$TMP/body")" ]]; then
  ok "el conjunto de reglas es idéntico antes y después (updated_at $(jq -r .updated_at "$TMP/body"))"
else
  fail "el conjunto de reglas cambió durante la comprobación"
fi
gh_api GET "/repos/$ORG/$REPO/branches/$BRANCH"
check "$BRANCH sigue en ${MAIN_BEFORE:0:7}" "$BRANCH cambió" test "$(jq -r .commit.sha "$TMP/body")" = "$MAIN_BEFORE"

log_end
