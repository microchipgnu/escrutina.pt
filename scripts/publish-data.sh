#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────
#  publish-data.sh — packages the local data dirs and uploads
#  them as assets of a new GitHub Release.
#
#  Usage:
#    bash scripts/publish-data.sh                    # tag = data-YYYY-MM-DD
#    bash scripts/publish-data.sh data-2026-04-23    # custom tag
#
#  Env:
#    RELEASE_TARGET=<full sha>  tag that commit instead of the default branch
#    RELEASE_DRAFT=1            create a draft (the scheduled refresh does this;
#                               merging its PR publishes the draft)
#
#  Requires: gh CLI authenticated, and a remote repo set up
#  (git remote add origin ... + at least one push).
# ─────────────────────────────────────────────────────────────
set -euo pipefail

TAG="${1:-data-$(date +%Y-%m-%d)}"
TITLE="${2:-Data snapshot $TAG}"

WORK="$(mktemp -d)"
trap "rm -rf '$WORK'" EXIT

echo "→ packaging raw/base (xlsx source files)"
tar -czf "$WORK/raw-base.tar.gz" raw/base/

echo "→ packaging raw/ept (largest: ~1.3 GB uncompressed)"
tar -czf "$WORK/raw-ept.tar.gz" raw/ept/

echo "→ packaging raw/parlamento"
tar -czf "$WORK/raw-parlamento.tar.gz" raw/parlamento/

LATEST_LEAD="$(ls -t leads/*.ndjson 2>/dev/null | head -1 || true)"
if [ -n "$LATEST_LEAD" ]; then
  echo "→ compressing $LATEST_LEAD"
  gzip -c "$LATEST_LEAD" > "$WORK/leads-latest.ndjson.gz"
fi

echo "→ creating release $TAG"
set -x
gh release create "$TAG" \
  ${RELEASE_TARGET:+--target "$RELEASE_TARGET"} \
  ${RELEASE_DRAFT:+--draft} \
  --title "$TITLE" \
  --notes "Data snapshot generated $(date -u +%Y-%m-%dT%H:%M:%SZ). Restore locally with \`bash scripts/fetch-data.sh $TAG\`." \
  datasets/contratos/contratos-*.ndjson \
  "$WORK/raw-base.tar.gz" \
  "$WORK/raw-ept.tar.gz" \
  "$WORK/raw-parlamento.tar.gz" \
  ${LATEST_LEAD:+"$WORK/leads-latest.ndjson.gz"}
set +x

echo "✓ done."
echo "   view: gh release view $TAG --web"
