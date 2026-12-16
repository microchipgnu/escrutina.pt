# Contributing to escrutina.pt

Thanks for helping. Fixes to the pipeline, the site, the docs, and
corrections to the data are all welcome. Issues and pull requests can be
written in Portuguese or English.

## Ground rules

This project publishes facts about named people, so accuracy matters more
than speed.

- **Descriptive, never accusatory.** Findings say "X declared Y; the state
  paid Y Z€ via procedure P". They do not assert wrongdoing. Keep that
  tone in code, copy, and commit messages.
- **Every claim cites a public source.** If you add or change a fact, it
  must trace back to a source URL.
- **Only what the sources publish.** Don't add personal data that the
  public sources don't expose. Fields a titular opposed publishing
  (`oppositionKeys` in EpT) are dropped at ingestion and must stay dropped.
- **Spotted a wrong record?** Open an issue with the page on escrutina.pt
  and the source link showing the correct value.

## Setup

Requirements: [Bun](https://bun.sh) 1.3+ and Node 22.12+ (the Astro CLI
runs on Node).

```bash
git clone https://github.com/microchipgnu/escrutina.pt
cd escrutina.pt
bun install
cd site && bun install
bun run dev        # http://localhost:4321/
```

That's enough to work on the code and the site. The ~5 GB data snapshot
is only needed to run the ingest/analysis pipelines; see
[README.md](README.md#quick-start) (`bun run data:fetch`, needs the
GitHub CLI).

## Before you open a PR

Run what CI runs. All three must pass:

```bash
bun run typecheck
bun test
cd site && bun run build   # builds ~16k static pages, takes a little while
```

`bun test` includes data-contract tests: every
`datasets/politicos/entries/*.json` must parse with the `Politico` schema,
and every `findings/*.json` needs a sibling `.md`, the required keys, and a
non-empty `disclaimer`.

## Pull requests

1. Fork, create a branch, and open the PR against `main`.
2. Keep it focused: one change per PR is easier to review.
3. In the description, say **why** the change is needed and **how you
   checked it** (commands run, pages looked at).

Every PR runs GitHub Actions CI (typecheck, tests, site build). Vercel
also builds a preview of the site. For PRs from forks, Vercel posts an
authorization link on the PR and a maintainer approves it before the
preview builds, so expect a short wait.

## Findings

A finding is a pair of files in `findings/`: `<slug>.json` (structured
data) and `<slug>.md` (narrative). Generate the JSON rather than writing
it by hand:

```bash
bun run finding <holderId> <companyNif> --slug=YYYY-MM-short-name
```

New findings start as `status: "draft"`. Drafts don't render on the site
unless you build with `SHOW_DRAFTS=1`. Moving a finding to
`"published"` is a maintainer decision made after review.

## Data and generated files

- Files under `datasets/` are pipeline output. To change them, change the
  scraper or analysis code in `src/` and regenerate, rather than
  hand-editing the output.
- Never commit large data. Contracts NDJSON, `raw/`, and `leads/` are
  git-ignored and published as GitHub Release assets by maintainers
  (`bun run data:publish`).

## Where things are

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the code is laid out
- [docs/METHODOLOGY.md](docs/METHODOLOGY.md): decoding, joins, tiers, known limitations
- [docs/DATA-SOURCES.md](docs/DATA-SOURCES.md): every source and what we take from it
- [site/README.md](site/README.md): the Astro site, routes, and data contract

## License

By contributing, you agree that your contributions are licensed under the
[MIT License](LICENSE).
