#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────
#  refresh.sh — pull the latest upstream data and rebuild derived output.
#
#  Every stage is freshness-aware: files that already match what upstream
#  publishes are skipped, so re-running this is cheap.
#
#  Usage:
#    bash scripts/refresh.sh                # BASE sources + rebuild joins
#    bash scripts/refresh.sh --with-ept     # also re-check every EpT holder (~30 min)
#    bash scripts/refresh.sh --with-parlamento
#    bash scripts/refresh.sh --all          # everything
#    bash scripts/refresh.sh --force        # re-download even if it looks current
#    bash scripts/refresh.sh --years 2025-2026   # limit BASE to these years
# ─────────────────────────────────────────────────────────────
set -euo pipefail

YEARS="2012-$(date +%Y)"
FORCE=""
WITH_EPT=0
WITH_PARLAMENTO=0

while [ $# -gt 0 ]; do
  case "$1" in
    --years) YEARS="$2"; shift 2 ;;
    --force) FORCE="--force"; shift ;;
    --with-ept) WITH_EPT=1; shift ;;
    --with-parlamento) WITH_PARLAMENTO=1; shift ;;
    --all) WITH_EPT=1; WITH_PARLAMENTO=1; shift ;;
    *) echo "unknown flag: $1" >&2; exit 2 ;;
  esac
done

step() { printf '\n\033[1m── %s\033[0m\n' "$1"; }

step "freshness check"
bun run src/scrapers/base-freshness.ts || true

step "BASE contratos ($YEARS)"
bun run src/scrapers/base-contratos.ts "$YEARS" $FORCE

step "BASE anúncios ($YEARS)"
bun run src/scrapers/base-anuncios.ts "$YEARS" $FORCE

step "BASE modificações ($YEARS)"
bun run src/scrapers/base-modificacoes.ts "$YEARS" $FORCE

step "BASE entidades"
bun run src/scrapers/base-entidades.ts $FORCE

if [ "$WITH_EPT" = "1" ]; then
  # --refresh ingests newly-listed holders and re-ingests only those whose
  # declaration set changed: ~2 API calls per unchanged holder, ~30 min for
  # the full register (measured 2026-12). --force (a full ~12h re-crawl) stays
  # a deliberate, manual step.
  step "EpT — new holders + changed declarations"
  bun run src/scrapers/ept-batch-all.ts --refresh
fi

if [ "$WITH_PARLAMENTO" = "1" ]; then
  step "parlamento — deputy activity (XIV–XVII)"
  bun run src/scrapers/parlamento-atividade.ts 14-17 --force
fi

step "join: BASE × politicos"
bun run src/analysis/join-base-politicos.ts

step "rank leads"
bun run src/analysis/rank-leads.ts

step "rollups (site data)"
bun run src/analysis/build-rollups.ts

if [ "$WITH_PARLAMENTO" = "1" ]; then
  step "join: parlamento × politicos"
  bun run src/analysis/join-parlamento-politicos.ts
fi

step "done"
bun run src/scrapers/base-freshness.ts | tail -5
