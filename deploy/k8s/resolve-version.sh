#!/usr/bin/env bash
set -euo pipefail

REPO="${REPO:-KoushikSahu/yaFPL}"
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

# Images are tagged with git commit SHAs; expand short git SHAs to full 40-char commit SHAs.
resolve_commit_sha() {
  local ref="$1"
  if [[ "$ref" =~ ^[0-9a-fA-F]{40}$ ]]; then
    printf '%s' "${ref,,}"
    return 0
  fi
  local sha=""
  if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    sha="$(git rev-parse --verify "${ref}^{commit}" 2>/dev/null || true)"
  fi
  if [[ -z "$sha" ]]; then
    sha="$(curl -fsSL "https://api.github.com/repos/${REPO}/commits/${ref}" 2>/dev/null | jq -r '.sha // empty' || true)"
  fi
  if [[ -z "$sha" || ! "$sha" =~ ^[0-9a-f]{40}$ ]]; then
    return 1
  fi
  printf '%s' "$sha"
}

VERSION="${1:-}"

if [[ -n "$VERSION" ]]; then
  if [[ ! "$VERSION" =~ ^[0-9a-fA-F]{7,40}$ ]]; then
    echo "Invalid version '${VERSION}': expected a 7-40 character hex git SHA." >&2
    exit 1
  fi
  if ! FULL_SHA="$(resolve_commit_sha "$VERSION")"; then
    echo "Unable to resolve commit '${VERSION}' in ${REPO}." >&2
    exit 1
  fi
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
