#!/usr/bin/env bash
# fork/actions-guard.sh: deja activo en el fork solo hub-release.yml (FORK.md §7).
#   fork/actions-guard.sh              aplica la política de actions y desactiva por la API
#                                      todo workflow registrado que no sea hub-release.yml;
#                                      habilita hub-release.yml si ya está registrado
#   fork/actions-guard.sh --check      solo informa; exit 1 si algo está fuera de lugar
#   fork/actions-guard.sh --sync-main  sincroniza main del fork con upstream con Actions
#                                      apagado (si no, el push a main dispara los de upstream)
#                                      y después aplica el guard
#   fork/actions-guard.sh --recover-main SHA  recupera main incorrecto con lease exacta
# Correrlo al habilitar Actions y antes de publicar un tag hub. main se sincroniza
# solo con --sync-main.
set -o errexit -o nounset -o pipefail

REPO_SLUG="${FORK_REPO:-Fede654/orca}"
KEEP=".github/workflows/hub-release.yml"
API="repos/$REPO_SLUG/actions/permissions"
# hub-release.yml y sus acciones compuestas usan acciones de GitHub (actions/*) y pnpm/setup.
PATTERNS=('pnpm/setup@*')
MODE="${1:-}"
EXPECTED_BAD_SHA=""
case "$MODE" in
  ""|--check|--sync-main) [ "$#" -le 1 ] || exit 1 ;;
  --recover-main)
    [ "$#" -eq 2 ] && [[ "$2" =~ ^[0-9a-f]{40}$ ]] ||
      { echo "actions-guard: --recover-main requiere el SHA completo de main incorrecto" >&2; exit 1; }
    EXPECTED_BAD_SHA="$2"
    ;;
  *) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac

command -v gh >/dev/null || { echo "actions-guard: hace falta gh" >&2; exit 1; }

apply_policy() {
  gh api -X PUT "$API" -F enabled=true -f allowed_actions=selected >/dev/null
  local args=() p
  for p in "${PATTERNS[@]}"; do args+=(-f "patterns_allowed[]=$p"); done
  gh api -X PUT "$API/selected-actions" -F github_owned_allowed=true -F verified_allowed=false "${args[@]}" >/dev/null
}

check_policy() {
  local want got permissions selected
  want="true selected true false $(printf '%s,' "${PATTERNS[@]}")"
  permissions="$(gh api "$API" --jq '"\(.enabled) \(.allowed_actions)"')" || return 1
  selected="$(gh api "$API/selected-actions" --jq '"\(.github_owned_allowed) \(.verified_allowed) \(.patterns_allowed | sort | join(","))"')" || return 1
  got="$permissions $selected,"
  echo "política de actions: $got"
  [ "$got" = "$want" ]
}

sync_main_ssh() (
  local upstream_sha fork_sha scratch prefix remote_upstream
  # Only the known upstream and fork SSH remotes are allowed in this recovery.
  [ "$REPO_SLUG" = "Fede654/orca" ] &&
    [ "$(git remote get-url --all origin)" = "git@github.com:stablyai/orca.git" ] &&
    [ "$(git remote get-url --all pr-fede654-orca)" = "git@github.com:Fede654/orca.git" ] &&
    [ "$(git remote get-url --push --all pr-fede654-orca)" = "git@github.com:Fede654/orca.git" ] ||
    { echo "actions-guard: remotes SSH no coinciden con upstream y fork" >&2; return 1; }

  # FETCH_HEAD and ordinary tracking refs can be overwritten by concurrent fetches.
  scratch="$(mktemp -d "${TMPDIR:-/tmp}/orca-main-sync.XXXXXXXXXX")"
  prefix="refs/orca-actions-guard/${scratch##*/}"
  trap 'git update-ref -d "$prefix/upstream"; git update-ref -d "$prefix/fork"; rmdir "$scratch"' EXIT

  git fetch --no-tags --no-recurse-submodules --no-write-fetch-head --refmap='' origin "refs/heads/main:$prefix/upstream"
  upstream_sha="$(git rev-parse --verify "$prefix/upstream^{commit}")"
  git fetch --no-tags --no-recurse-submodules --no-write-fetch-head --refmap='' pr-fede654-orca "refs/heads/main:$prefix/fork"
  fork_sha="$(git rev-parse --verify "$prefix/fork^{commit}")"

  remote_upstream="$(git ls-remote --exit-code origin refs/heads/main)"
  [ "$remote_upstream" = "$upstream_sha"$'\t'refs/heads/main ] ||
    { echo "actions-guard: main upstream cambió durante la sincronización" >&2; return 1; }

  local push_args=(--no-force --no-mirror --no-follow-tags --recurse-submodules=no)
  if [ "$MODE" = "--recover-main" ]; then
    [ "$fork_sha" = "$EXPECTED_BAD_SHA" ] ||
      { echo "actions-guard: main del fork no coincide con el SHA esperado" >&2; return 1; }
    push_args+=("--force-with-lease=refs/heads/main:$EXPECTED_BAD_SHA")
  else
    git merge-base --is-ancestor "$fork_sha" "$upstream_sha" ||
      { echo "actions-guard: main del fork diverge de upstream" >&2; return 1; }
  fi
  git push "${push_args[@]}" pr-fede654-orca "$upstream_sha:refs/heads/main"
)

if [ "$MODE" = "--sync-main" ] || [ "$MODE" = "--recover-main" ]; then
  gh api -X PUT "$API" -F enabled=false >/dev/null
  trap 'apply_policy; echo "Actions reactivado"' EXIT
  echo "Actions apagado; sincronizando main de $REPO_SLUG con upstream…"
  if [ "$MODE" = "--recover-main" ]; then
    sync_main_ssh
  elif ! gh repo sync "$REPO_SLUG" --branch main; then
    echo "actions-guard: gh repo sync falló; intentando avance rápido por SSH…" >&2
    sync_main_ssh
  fi
fi

[ "$MODE" = "--check" ] || apply_policy

rows="$(gh api --paginate "repos/$REPO_SLUG/actions/workflows?per_page=100" \
  --jq '.workflows[] | [.id, .state, .path] | @tsv')"
total=0 active=0 disabled_now=0 keep_id="" keep_state=""
while IFS=$'\t' read -r id state path; do
  [ -n "${id:-}" ] || continue
  total=$((total+1))
  if [ "$path" = "$KEEP" ]; then
    keep_id="$id"
    keep_state="$state"
    continue
  fi
  [ "$state" = "active" ] || continue
  active=$((active+1))
  if [ "$MODE" = "--check" ]; then
    echo "  activo: $path"
  else
    gh api -X PUT "repos/$REPO_SLUG/actions/workflows/$id/disable" >/dev/null
    disabled_now=$((disabled_now+1))
  fi
done <<<"$rows"

if [ "$MODE" = "--check" ]; then
  echo "workflows registrados: $total; de upstream activos: $active"
  echo "$KEEP: ${keep_state:-no registrado}"
  check_policy && [ "$active" -eq 0 ] && [ "$keep_state" = "active" ]
else
  if [ -n "$keep_id" ] && [ "$keep_state" != "active" ]; then
    gh api -X PUT "repos/$REPO_SLUG/actions/workflows/$keep_id/enable" >/dev/null
    echo "  habilitado: $KEEP"
  fi
  echo "workflows registrados: $total; desactivados ahora: $disabled_now"
  if [ -z "$keep_id" ]; then
    echo "$KEEP todavía no está registrado; verificá con --check antes de publicar"
  fi
fi
