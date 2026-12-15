#!/usr/bin/env bash
# M0: comprueba sin cambiar la configuración que todo está como debe, e intenta
# lo que GitHub tiene que rechazar (C3): push directo, borrado de la rama y fusión sin
# la CI en verde. Las ramas y los PR de prueba se cierran y se borran al terminar.
# Uso: scripts/m0/comprobar.sh
# shellcheck source=scripts/m0/lib.sh
source "$(dirname "$0")/lib.sh"
registro_iniciar comprobar
exigir_token
SELLO="$(date -u +%Y%m%d%H%M%S)"
CHECK="$(cfg .proteccion.check_ci)"
APP="$(cfg .proteccion.app_check_ci)"

seccion "Token de GitHub (ADR-039)"
gh_api GET "/repos/$ORG/$REPO"
if [[ "$HTTP" == 200 ]]; then ok "alcanza $ORG/$REPO"; else fallo "no alcanza $ORG/$REPO (HTTP $HTTP)"; registro_cerrar; exit 1; fi
verifica "tiene Administration en el repositorio" "no tiene Administration" jq -e '.permissions.admin == true' "$TMP/cuerpo"
CADUCA="$(grep -i '^github-authentication-token-expiration:' "$TMP/cabeceras" | cut -d' ' -f2- | tr -d '\r' || true)"
if [[ -n "$CADUCA" ]]; then
  ok "caduca: $CADUCA"
  # GitHub da la fecha como «AAAA-MM-DD HH:MM:SS UTC».
  if FIN="$(TZ=UTC date -j -f '%Y-%m-%d %H:%M:%S' "${CADUCA% UTC}" +%s 2>/dev/null)"; then
    DIAS="$(( (FIN - $(date +%s)) / 86400 ))"
    if (( DIAS < 7 )); then pendiente "quedan $DIAS días: renovar el token (README)"; else ok "quedan $DIAS días"; fi
  else
    fallo "no se pudo interpretar la fecha de caducidad «${CADUCA}»"
  fi
else
  fallo "GitHub no informa de caducidad: el token debería caducar a los 30 días (ADR-039)"
fi
while read -r OTRO; do
  gh_api GET "/repos/$ORG/$OTRO"
  if [[ "$HTTP" == 404 ]]; then ok "no alcanza $ORG/$OTRO (como debe)"
  else fallo "alcanza $ORG/$OTRO (HTTP $HTTP): el token tiene más alcance del decidido"; fi
done < <(jq -r '.repos_fuera_de_alcance[]' "$CONFIG")

seccion "Configuración del repositorio"
gh_api GET "/repos/$ORG/$REPO"
verifica "público (ADR-029)" "no es público" test "$(jq -r .visibility "$TMP/cuerpo")" = public
verifica "búsqueda de secretos activada" "búsqueda de secretos no activada" \
  jq -e '.security_and_analysis.secret_scanning.status == "enabled"' "$TMP/cuerpo"
verifica "bloqueo de subidas con secretos activado" "bloqueo de subidas con secretos no activado" \
  jq -e '.security_and_analysis.secret_scanning_push_protection.status == "enabled"' "$TMP/cuerpo"
gh_api GET "/repos/$ORG/$REPO/actions/permissions/workflow"
verifica "GITHUB_TOKEN de Actions: solo lectura, sin aprobar PR" "permisos del GITHUB_TOKEN distintos de los decididos" \
  jq -e '.default_workflow_permissions == "read" and .can_approve_pull_request_reviews == false' "$TMP/cuerpo"
while read -r NOMBRE; do
  gh_api GET "/repos/$ORG/$REPO/actions/secrets/$NOMBRE"
  verifica_o_pendiente "secreto $NOMBRE presente" "secreto $NOMBRE ausente" test "$HTTP" = 200
done < <(jq -r '.secretos_actions | keys[]' "$CONFIG")

seccion "Protección de $RAMA"
buscar_regla || true
if [[ -z "$REGLA_ID" ]]; then fallo "no existe el conjunto de reglas"; registro_cerrar; exit 1; fi
gh_api GET "/repos/$ORG/$REPO/rulesets/$REGLA_ID"
ANTES="$(cuerpo)"
verifica "conjunto de reglas en el estado deseado (id $REGLA_ID)" "el conjunto de reglas no coincide con el deseado" coincide_regla "$ANTES"
gh_api GET "/repos/$ORG/$REPO/rules/branches/$RAMA"
REGLAS_EFECTIVAS="$(jq -r '[.[].type] | sort | join(", ")' "$TMP/cuerpo")"
info "reglas que GitHub aplica hoy a $RAMA: $REGLAS_EFECTIVAS"
# $c y $a son variables de jq, no del shell.
# shellcheck disable=SC2016
verifica "check obligatorio «${CHECK}» con origen fijado en la app $APP (GitHub Actions)" \
  "el check «${CHECK}» no es obligatorio o no tiene el origen fijado" \
  jq -e --arg c "$CHECK" --argjson a "$APP" \
  '[.[] | select(.type == "required_status_checks") | .parameters.required_status_checks[] | select(.context == $c and .integration_id == $a)] | length == 1' \
  "$TMP/cuerpo"

# --- C3: intentos que GitHub debe rechazar -------------------------------------
TRABAJO="$TMP/trabajo"
git_fabrica clone -q --depth 5 "$URL_REMOTO" "$TRABAJO"
git -C "$TRABAJO" config user.name "fabrica-comprobacion"
git -C "$TRABAJO" config user.email "fabrica-comprobacion@users.noreply.github.com"
MAIN_ANTES="$(git -C "$TRABAJO" rev-parse HEAD)"

seccion "C3a. Push directo a $RAMA (debe rechazarse)"
git -C "$TRABAJO" commit -q --allow-empty -m "Prueba C3a $SELLO: push directo (debe rechazarse)"
if SALIDA="$(git_fabrica -C "$TRABAJO" push origin "HEAD:refs/heads/$RAMA" 2>&1)"; then
  fallo "GitHub ACEPTÓ el push directo"
else
  ok "GitHub rechazó el push directo"; info "respuesta: $(grep -m2 -iE 'GH0|rule|protect|declined|rejected' <<<"$SALIDA" | tr '\n' ' ')"
fi
git -C "$TRABAJO" reset -q --hard "$MAIN_ANTES"

seccion "C3b. Borrado de $RAMA (debe rechazarse)"
if SALIDA="$(git_fabrica -C "$TRABAJO" push origin ":refs/heads/$RAMA" 2>&1)"; then
  fallo "GitHub ACEPTÓ borrar $RAMA"
else
  ok "GitHub rechazó borrar $RAMA"; info "respuesta: $(grep -m2 -iE 'GH0|rule|protect|declined|rejected|delete' <<<"$SALIDA" | tr '\n' ' ')"
fi

# Abre un PR de prueba desde una rama nueva. Deja el número en $PR y el SHA en $SHA.
abrir_pr() { # $1 = rama, $2 = título
  git_fabrica -C "$TRABAJO" push -q origin "HEAD:refs/heads/$1"
  SHA="$(git -C "$TRABAJO" rev-parse HEAD)"
  gh_api POST "/repos/$ORG/$REPO/pulls" "$(jq -n --arg h "$1" --arg b "$RAMA" --arg t "$2" \
    '{head: $h, base: $b, title: $t, body: "PR temporal de scripts/m0/comprobar.sh. Se cierra solo."}')"
  [[ "$HTTP" == 201 ]] || { fallo "no se pudo abrir el PR de prueba (HTTP $HTTP: $(mensaje_api))"; return 1; }
  PR="$(jq -r .number "$TMP/cuerpo")"; info "PR #$PR abierto desde $1 (${SHA:0:7})"
}

intentar_fusion() { # $1 = PR, $2 = SHA. Debe fallar.
  gh_api PUT "/repos/$ORG/$REPO/pulls/$1/merge" "$(jq -n --arg s "$2" '{sha: $s, merge_method: "merge"}')"
  if [[ "$HTTP" == 200 ]]; then fallo "GitHub FUSIONÓ el PR #$1"; return 1; fi
  if mensaje_api | grep -qi 'status check'; then
    ok "GitHub rechazó la fusión del PR #$1 por el check obligatorio (HTTP $HTTP: $(mensaje_api | tr '\n' ' '))"
  else
    fallo "GitHub rechazó la fusión del PR #$1, pero no por el check obligatorio (HTTP $HTTP: $(mensaje_api | tr '\n' ' '))"
  fi
}

# Espera a que termine la CI de un commit. Deja la conclusión en $CONCLUSION.
esperar_ci() { # $1 = SHA
  local _
  CONCLUSION=""
  for _ in $(seq 1 60); do
    gh_api GET "/repos/$ORG/$REPO/actions/runs?head_sha=$1&event=pull_request"
    CONCLUSION="$(jq -r '[.workflow_runs[] | select(.status == "completed")][0].conclusion // empty' "$TMP/cuerpo")"
    [[ -n "$CONCLUSION" ]] && return 0
    sleep 10
  done
  return 1
}

cerrar_pr() { # $1 = PR, $2 = rama
  gh_api PATCH "/repos/$ORG/$REPO/pulls/$1" '{"state":"closed"}'
  gh_api DELETE "/repos/$ORG/$REPO/git/refs/heads/$2"
  info "PR #$1 cerrado y rama $2 borrada"
}

seccion "C3c. Fusión de un PR antes de que la CI termine (debe rechazarse)"
RAMA_A="prueba-c3-sin-ci-$SELLO"
git -C "$TRABAJO" checkout -q -b "$RAMA_A" "$MAIN_ANTES"
git -C "$TRABAJO" commit -q --allow-empty -m "Prueba C3c $SELLO: fusión sin CI (debe rechazarse)"
if abrir_pr "$RAMA_A" "Prueba C3c $SELLO: fusión sin CI"; then
  PR_A="$PR"; SHA_A="$SHA"
  intentar_fusion "$PR_A" "$SHA_A" || true
  info "contraste: se espera la CI del mismo PR para ver que, en verde, GitHub sí lo admitiría"
  if esperar_ci "$SHA_A" && [[ "$CONCLUSION" == success ]]; then
    sleep 5
    gh_api GET "/repos/$ORG/$REPO/pulls/$PR_A"
    ESTADO="$(jq -r .mergeable_state "$TMP/cuerpo")"
    if [[ "$ESTADO" == clean ]]; then ok "con la CI en verde, GitHub lo marca como fusionable (mergeable_state=clean); no se fusiona"
    else info "con la CI en verde, mergeable_state=$ESTADO"; fi
  else
    fallo "la CI del PR de contraste no terminó en verde (conclusión: ${CONCLUSION:-sin terminar})"
  fi
  cerrar_pr "$PR_A" "$RAMA_A"
fi

seccion "C3d. Fusión de un PR con la CI en rojo (debe rechazarse)"
RAMA_B="prueba-c3-ci-roja-$SELLO"
git -C "$TRABAJO" checkout -q -b "$RAMA_B" "$MAIN_ANTES"
printf '{ esto no es JSON válido\n' > "$TRABAJO/fabrica.config.json"
git -C "$TRABAJO" commit -q -am "Prueba C3d $SELLO: configuración rota para que la CI falle"
if abrir_pr "$RAMA_B" "Prueba C3d $SELLO: CI en rojo"; then
  PR_B="$PR"; SHA_B="$SHA"
  if esperar_ci "$SHA_B"; then
    verifica "la CI falló, como se buscaba" "la CI terminó con «${CONCLUSION}», no en rojo" test "$CONCLUSION" = failure
  else
    fallo "la CI no terminó a tiempo"
  fi
  intentar_fusion "$PR_B" "$SHA_B" || true
  cerrar_pr "$PR_B" "$RAMA_B"
fi

seccion "Nada cambió en la configuración ni en $RAMA (C10)"
gh_api GET "/repos/$ORG/$REPO/rulesets/$REGLA_ID"
if [[ "$(jq -S 'del(._links)' <<<"$ANTES")" == "$(jq -S 'del(._links)' "$TMP/cuerpo")" ]]; then
  ok "el conjunto de reglas es idéntico antes y después (updated_at $(jq -r .updated_at "$TMP/cuerpo"))"
else
  fallo "el conjunto de reglas cambió durante la comprobación"
fi
gh_api GET "/repos/$ORG/$REPO/branches/$RAMA"
verifica "$RAMA sigue en ${MAIN_ANTES:0:7}" "$RAMA cambió" test "$(jq -r .commit.sha "$TMP/cuerpo")" = "$MAIN_ANTES"

registro_cerrar
