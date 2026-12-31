#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NAMESPACE="${NAMESPACE:-yafpl}"
ROLLOUT_TIMEOUT="${ROLLOUT_TIMEOUT:-180s}"
ML_WAIT_TIMEOUT="${ML_WAIT_TIMEOUT:-900}"
ML_POLL_INTERVAL="${ML_POLL_INTERVAL:-15}"
RENDER_ONLY=0

if [[ "${1:-}" == "--render" ]]; then
  RENDER_ONLY=1
  shift
fi

TAG="${1:-}"
if [[ -z "$TAG" || ! "$TAG" =~ ^[0-9a-zA-Z._-]+$ ]]; then
  echo "Usage: $0 [--render] <image-tag>" >&2
  exit 1
fi

if [[ -z "${KUBECTL:-}" ]]; then
  if command -v k3s >/dev/null 2>&1; then
    KUBECTL="k3s kubectl"
  else
    KUBECTL="kubectl"
  fi
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
cp -r "$SCRIPT_DIR/." "$TMP_DIR/"

sed -E -i "s|^([[:space:]]*newTag:[[:space:]]*).*|\1\"${TAG}\"|" "$TMP_DIR/kustomization.yaml"

if [[ "$RENDER_ONLY" -eq 1 ]]; then
  if command -v kustomize >/dev/null 2>&1; then
    rendered="$(kustomize build "$TMP_DIR")"
  else
    rendered="$($KUBECTL kustomize "$TMP_DIR")"
  fi
  for img in yafpl-api yafpl-web yafpl-ml; do
    if ! grep -q "ghcr.io/koushiksahu/${img}:${TAG}" <<<"$rendered"; then
      echo "Rendered manifests missing expected image ghcr.io/koushiksahu/${img}:${TAG}" >&2
      exit 1
    fi
  done
  echo "Manifest render OK for tag ${TAG}"
  exit 0
fi

wait_for_ml_job() {
  local elapsed=0
  while true; do
    local active
    active="$($KUBECTL -n "$NAMESPACE" get pods -l app=ml --field-selector=status.phase!=Succeeded,status.phase!=Failed -o name 2>/dev/null || true)"
    if [[ -z "$active" ]]; then
      return 0
    fi
    if (( elapsed >= ML_WAIT_TIMEOUT )); then
      echo "Timed out after ${ML_WAIT_TIMEOUT}s waiting for active ML pods: ${active}" >&2
      return 1
    fi
    echo "ML job active (${active//$'\n'/, }); waiting ${ML_POLL_INTERVAL}s (${elapsed}/${ML_WAIT_TIMEOUT}s)..."
    sleep "$ML_POLL_INTERVAL"
    elapsed=$((elapsed + ML_POLL_INTERVAL))
  done
}

get_revision() {
  $KUBECTL -n "$NAMESPACE" get deployment "$1" \
    -o jsonpath='{.metadata.annotations.deployment\.kubernetes\.io/revision}' 2>/dev/null || true
}

rollback_changed() {
  local pre_api="$1" pre_web="$2"
  echo "Rollout failed; checking deployments for targeted rollback..." >&2
  $KUBECTL -n "$NAMESPACE" get pods -o wide >&2 || true

  local d pre post
  for d in api web; do
    if [[ "$d" == "api" ]]; then pre="$pre_api"; else pre="$pre_web"; fi
    post="$(get_revision "$d")"
    if [[ -n "$pre" && -n "$post" && "$post" =~ ^[0-9]+$ && "$pre" =~ ^[0-9]+$ ]] && (( post > pre )); then
      echo "Rolling back deployment/${d} from revision ${post} to ${pre}..." >&2
      $KUBECTL -n "$NAMESPACE" rollout undo "deployment/${d}" --to-revision="$pre" >&2
      $KUBECTL -n "$NAMESPACE" rollout status "deployment/${d}" --timeout="$ROLLOUT_TIMEOUT" >&2
    else
      echo "Leaving deployment/${d} untouched (revision ${pre:-none} -> ${post:-none})." >&2
    fi
  done
}

wait_for_ml_job

PRE_REV_API="$(get_revision api)"
PRE_REV_WEB="$(get_revision web)"
echo "Pre-apply revisions: api=${PRE_REV_API:-none}, web=${PRE_REV_WEB:-none}"

$KUBECTL apply -k "$TMP_DIR"

if ! $KUBECTL -n "$NAMESPACE" rollout status deployment/api --timeout="$ROLLOUT_TIMEOUT" \
  || ! $KUBECTL -n "$NAMESPACE" rollout status deployment/web --timeout="$ROLLOUT_TIMEOUT"; then
  rollback_changed "$PRE_REV_API" "$PRE_REV_WEB"
  exit 1
fi

echo "Post-apply revisions: api=$(get_revision api), web=$(get_revision web)"
echo "DEPLOY_OK:${TAG}"
