#!/usr/bin/env bash
# Regla de permisos de Claude Code (ADR-043): Claude no fusiona PR; lo hace el propietario.
# Recibe por la entrada estándar el JSON de la herramienta Bash y bloquea (código 2)
# las órdenes que fusionan. Límite declarado: no ve lo que hace un script por dentro.
set -euo pipefail
ORDEN="$(jq -r '.tool_input.command // empty')"
if grep -qiE 'gh[[:space:]]+pr[[:space:]]+merge|/pulls/[0-9]+/merge|merge-async|enablePullRequestAutoMerge|mergePullRequest' <<<"$ORDEN"; then
  echo "Bloqueado (ADR-043): Claude no fusiona PR. La fusión la hace el propietario en GitHub." >&2
  exit 2
fi
exit 0
