#!/usr/bin/env bash
set -euo pipefail

OWNER="${OWNER:-koushiksahu}"
MASTER_REF="${MASTER_REF:-HEAD}"
MAX_COMMITS="${MAX_COMMITS:-30}"
IMAGES=(yafpl-api yafpl-web yafpl-ml)
ACCEPT_HEADER="application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json"

declare -A TOKENS=()

# GHCR requires a Bearer token on /v2/ even for public packages; /token returns an anonymous pull-only token.
ensure_ghcr_token() {
  local img="$1"
  if [[ -z "${TOKENS[$img]:-}" ]]; then
    TOKENS[$img]="$(curl -fsSL "https://ghcr.io/token?scope=repository:${OWNER}/${img}:pull" | jq -r '.token')"
  fi
}

image_exists() {
  local img="$1" tag="$2"
  local code
  ensure_ghcr_token "$img"
  code="$(curl -sS -o /dev/null -w '%{http_code}' -I \
    -H "Authorization: Bearer ${TOKENS[$img]}" \
    -H "Accept: ${ACCEPT_HEADER}" \
    "https://ghcr.io/v2/${OWNER}/${img}/manifests/${tag}")"
  [[ "$code" == "200" ]]
}

check_all_images() {
  local tag="$1"
  local missing=()
  local img
  for img in "${IMAGES[@]}"; do
    if ! image_exists "$img" "$tag"; then
      missing+=("$img")
    fi
  done
  if (( ${#missing[@]} > 0 )); then
    MISSING_IMAGES="${missing[*]}"
    return 1
  fi
  return 0
}

VERSION="${1:-}"

if [[ -n "$VERSION" ]]; then
  if [[ ! "$VERSION" =~ ^[0-9a-fA-F]{40}$ ]]; then
    echo "Invalid version '${VERSION}': expected a full 40-character hex git commit SHA." >&2
    exit 1
  fi
  FULL_SHA="${VERSION,,}"
  if ! check_all_images "$FULL_SHA"; then
    echo "Version ${FULL_SHA} is missing GHCR image(s): ${MISSING_IMAGES}" >&2
    exit 1
  fi
  echo "Verified all 3 images in GHCR for ${FULL_SHA}" >&2
  printf '%s\n' "$FULL_SHA"
  exit 0
fi

while IFS= read -r sha; do
  [[ -z "$sha" ]] && continue
  if check_all_images "$sha"; then
    echo "Selected latest published release: ${sha}" >&2
    printf '%s\n' "$sha"
    exit 0
  fi
  echo "Skipping ${sha} (missing: ${MISSING_IMAGES})" >&2
done < <(git rev-list -n "$MAX_COMMITS" "$MASTER_REF")

echo "No commit in the last ${MAX_COMMITS} commits on ${MASTER_REF} has all 3 images published in GHCR." >&2
exit 1
