#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────
#  fetch-data.sh — restores the raw + derived data from the
#  GitHub Release into the local working tree.
#
#  Usage:
#    bash scripts/fetch-data.sh              # latest release
#    bash scripts/fetch-data.sh data-2026-04-23   # specific tag
#    bash scripts/fetch-data.sh --skip-if-present # bail early if data exists
#
#  Requires: gh CLI (https://cli.github.com) + gh auth login
# ─────────────────────────────────────────────────────────────
set -euo pipefail

SKIP_IF_PRESENT=0
TAG=""
for arg in "$@"; do
  case "$arg" in
    --skip-if-present) SKIP_IF_PRESENT=1 ;;
    --*) echo "unknown flag: $arg" >&2; exit 2 ;;
    *)   TAG="$arg" ;;
  esac
done

# ─ Idempotency: if a recognizable ndjson is already there, assume
# the fetch already ran and bail out quietly.
if [ "$SKIP_IF_PRESENT" = "1" ]; then
  if ls datasets/contratos/contratos-*.ndjson >/dev/null 2>&1; then
    echo "→ fetch-data: local data already present, skipping."
    echo "  (run \`bun run data:fetch\` to force a re-fetch)"
    exit 0
  fi
fi

# ─ Preflight: gh CLI present?
if ! command -v gh >/dev/null 2>&1; then
  cat >&2 <<'EOF'

╭─ fetch-data: gh CLI not found ───────────────────────────────╮
│ The GitHub CLI is required to download release assets.       │
│ Install: https://cli.github.com                              │
│ Then: gh auth login && bun run data:fetch                    │
╰──────────────────────────────────────────────────────────────╯
EOF
  [ "$SKIP_IF_PRESENT" = "1" ] && exit 0 || exit 1
fi

# ─ Preflight: authenticated?
if ! gh auth status >/dev/null 2>&1; then
  cat >&2 <<'EOF'

╭─ fetch-data: gh not authenticated ───────────────────────────╮
│ Run: gh auth login                                           │
│ Then: bun run data:fetch                                     │
╰──────────────────────────────────────────────────────────────╯
EOF
  [ "$SKIP_IF_PRESENT" = "1" ] && exit 0 || exit 1
fi

# ─ Preflight: can we resolve the repo?
REPO="${REPO:-$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null || true)}"
if [ -z "$REPO" ]; then
  cat >&2 <<'EOF'

╭─ fetch-data: could not resolve repo ─────────────────────────╮
│ Run from inside the repo clone, or set REPO=user/name        │
╰──────────────────────────────────────────────────────────────╯
EOF
  [ "$SKIP_IF_PRESENT" = "1" ] && exit 0 || exit 1
fi

# ─ Preflight: does a release exist?
if [ -z "$TAG" ]; then
  if ! gh release list --repo "$REPO" --limit 1 2>/dev/null | grep -q .; then
    cat >&2 <<EOF

╭─ fetch-data: no releases on $REPO ─╮
│ Nothing to fetch. The data snapshot hasn't been published yet.│
│ If you maintain this repo, run: bash scripts/publish-data.sh  │
╰──────────────────────────────────────────────────────────────╯
EOF
    [ "$SKIP_IF_PRESENT" = "1" ] && exit 0 || exit 1
  fi
fi

mkdir -p datasets/contratos raw/base raw/ept raw/parlamento leads

WORK="$(mktemp -d)"
trap "rm -rf '$WORK'" EXIT

echo "→ downloading from $REPO (${TAG:-latest release})"
if [ -n "$TAG" ]; then
  gh release download "$TAG" --repo "$REPO" --dir "$WORK"
else
  gh release download --repo "$REPO" --dir "$WORK"
fi

# ─ NDJSON contracts — one file per year, restored as-is
shopt -s nullglob
for f in "$WORK"/contratos-*.ndjson; do
  mv "$f" datasets/contratos/
done

# ─ Tarballs of raw/ subdirs. Extract any *.tar.gz in the release
# except the leads snapshot (which is gzipped, not tarballed).
shopt -s nullglob
for tarfile in "$WORK"/*.tar.gz; do
  name="$(basename "$tarfile")"
  case "$name" in
    leads-*) continue ;;
  esac
  echo "→ extracting $name"
  tar -xzf "$tarfile"
done

# ─ Leads (compressed)
if [ -f "$WORK/leads-latest.ndjson.gz" ]; then
  echo "→ decompressing leads-latest.ndjson.gz"
  gunzip -c "$WORK/leads-latest.ndjson.gz" > leads/base-politicos-latest.ndjson
fi

echo "✓ done. disk usage:"
du -sh datasets/contratos raw/base raw/ept raw/parlamento leads 2>/dev/null || true
