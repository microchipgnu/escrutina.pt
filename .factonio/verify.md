# Verification Harness: microchipgnu/escrutina.pt

Black-box playbook for Factonio `[verify:behavior]` cards and humans. Run every stage in order
(Launch -> Doctor -> Drive -> Evidence -> Cleanup) against a fresh checkout of the change under test.
This file describes how to run and observe the software; it is not implementation source.

- Schema: `.factonio/harness.json` (schema_version 4)
- Detected stack: node
- Generated at: 2026-12-14T14:31:56Z from `25922f0a45cefd9eb32aa9cd7bb28594f36e963e`

## Launch

Install, build, and start the artifact or CLI in a clean checkout.

```bash
bun install --frozen-lockfile --ignore-scripts
cd site && bun install --frozen-lockfile --ignore-scripts
cd site && bun run build
```

## Doctor

Prove the environment is ready before driving it (each command must exit 0).

```bash
git --version
node --version
bun --version
```

## Drive

Exercise the black-box surfaces: commands, HTTP probes, CLI or UI interactions.

_No commands detected; document them here._

## Evidence

Capture what proves each behavior.

- Record every command with its exit code and the last lines of stdout/stderr.
- Capture HTTP status + response bodies for each probed route and screenshots for UI surfaces.

## Cleanup

Tear down everything Launch and Drive started.

- Stop any background servers or processes started during Launch/Drive.
- Remove temporary directories, ports, and test data created during verification.

## Feature Map

| Feature | Surface | Paths | Verify with |
|---|---|---|---|
| `scripts` | Module | `scripts/**` | - |
| `site` | Module | `site/**` | - |
| `src` | Module | `src/**` | - |

## Hooks

Repo-defined checks (`static_check`, `architecture`, `code_health`, `property_test`, `mutation`, `formal_spec`, `visual_diff`, `o11y_check`, `flag_audit`, `custom`). Required hook failures reject; optional ones are disclosed limits; a stale required `formal_spec` fails closed.

- **site-build** (`custom`, required): `cd site && bun run build`
- **typecheck** (`static_check`, required): `bun run typecheck`
- **tests-js** (`custom`, required): `mkdir -p build/factonio && rm -f build/factonio/coverage-js.info && bun test --coverage --coverage-reporter=lcov --coverage-dir=build/factonio/coverage --reporter=junit --reporter-outfile=build/factonio/junit.xml && cp build/factonio/coverage/lcov.info build/factonio/coverage-js.info` [report: `{"parser":"lcov","path":"build/factonio/coverage/lcov.info","thresholds":{"min_changed_line_coverage":null,"min_line_coverage":null}}`]
- **code-health-js** (`code_health`, optional): `mkdir -p build/factonio && npx --no-install oxlint -c .factonio/oxlint-complexity.json -f sarif > build/factonio/complexity-js.sarif && test -f build/factonio/coverage-js.info && python3 .factonio/crap_check.py --complexity build/factonio/complexity-js.sarif --lcov build/factonio/coverage-js.info --out build/factonio/code-health-js.json` [changed_only: `true`; max_crap: `10`; report: `{"parser":"code_health","path":"build/factonio/code-health-js.json","thresholds":{"max_dry_failed":null,"max_error_count":0.0,"max_violation_count":0.0,"max_worst_crap":null}}`]
- **architecture-js** (`architecture`, optional): `mkdir -p build/factonio && npx --no-install depcruise --config .factonio/dependency-cruiser.cjs --ignore-known .factonio/dependency-cruiser-known-violations.json --output-type json src > build/factonio/depcruise.json && python3 .factonio/depcruise_to_sarif.py build/factonio/depcruise.json build/factonio/architecture-js.sarif && python3 .factonio/baseline_ratchet.py .factonio/dependency-cruiser-known-violations.json` [report: `{"parser":"sarif","path":"build/factonio/architecture-js.sarif","thresholds":{"max_error_count":0.0,"max_note_count":null,"max_total_count":null,"max_warning_count":null}}`]
- **property-tests-js** (`property_test`, optional): `npm test`
- **mutation** (`mutation`, optional): `npx --no-install stryker run` [changed_only: `true`; max_mutants: `50`; min_kill_rate: `80`]
