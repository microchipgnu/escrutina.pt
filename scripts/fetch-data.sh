#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────
#  fetch-data.sh — restores the raw + derived data from the
#  GitHub Release into the local working tree.
#
#  Usage:
#    bash scripts/fetch-data.sh              # latest release
#    bash scripts/fetch-data.sh data-2026-04-23   # specific tag
#
#  Requires: gh CLI (https://cli.github.com) + gh auth login
# ─────────────────────────────────────────────────────────────
set -euo pipefail

TAG="${1:-}"
REPO="${REPO:-$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null || true)}"

if [ -z "$REPO" ]; then
  echo "error: could not resolve repo. Run from inside the repo clone, or set REPO=user/name" >&2
  exit 1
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

# NDJSON contracts — one file per year, restored as-is
shopt -s nullglob
for f in "$WORK"/contratos-*.ndjson; do
  mv "$f" datasets/contratos/
done

# Tarballs of raw/ subdirs
for pair in "raw-base.tar.gz:." "raw-ept.tar.gz:." "raw-parlamento.tar.gz:."; do
  tarfile="${pair%:*}"
  destroot="${pair#*:}"
  if [ -f "$WORK/$tarfile" ]; then
    echo "→ extracting $tarfile"
    tar -xzf "$WORK/$tarfile" -C "$destroot"
  fi
done

# Leads (single large ndjson, gzip-compressed in the release)
if [ -f "$WORK/leads-latest.ndjson.gz" ]; then
  echo "→ decompressing leads-latest.ndjson.gz"
  gunzip -c "$WORK/leads-latest.ndjson.gz" > leads/base-politicos-latest.ndjson
fi

echo "✓ done. du:"
du -sh datasets/contratos raw/base raw/ept raw/parlamento leads 2>/dev/null || true
