# Publishing to GitHub

This project ships code + editorial content in git, and large raw/derived
data (~5 GB) as assets on a GitHub Release. This keeps the repo fast to
clone while every piece of data used by the editorials remains public and
versioned under the same repo.

## What goes where

| Path | Location | Size | Why |
|---|---|---|---|
| `src/` | git | 248 KB | Source of the ingest + analysis pipeline |
| `site/src/`, `site/public/`, `site/astro.config.mjs` | git | ~60 KB | Astro app source |
| `findings/` | git | 1.4 MB | Hand-written editorial JSON — the product |
| `docs/` | git | 36 KB | Methodology + this file |
| `datasets/politicos/` | git | 42 MB | Decoded EpT declarations; read by the site at build time |
| `datasets/parlamento/` | git | 27 MB | Parsed parliamentary activity NDJSON |
| `datasets/contratos/index.json` | git | 7 KB | Manifest used by the site |
| `package.json`, `bun.lock`, `tsconfig.json`, `README.md` | git | ~40 KB | Build manifests |
| `scripts/` | git | — | `fetch-data.sh`, `publish-data.sh` |
| **`datasets/contratos/*.ndjson`** | release asset | 3.6 GB | 16 yearly NDJSON files (109–445 MB each) |
| **`raw/base/`** | release asset (tarball) | 497 MB | Source XLSX from dados.gov.pt |
| **`raw/ept/`** | release asset (tarball) | 1.3 GB | EpT scraper JSON cache |
| **`raw/parlamento/`** | release asset (tarball) | 73 MB | Parlamento.pt scraper JSON cache |
| **`leads/`** | release asset (gzipped) | 1.4 GB | Three-way join output |

Rationale: GitHub rejects files over 100 MB (hard limit). The files listed
as release assets exceed that limit or would make the repo painful to clone
even if they fit. GitHub Release assets are free, have a 2 GB per-file
ceiling, and are served over unauthenticated public URLs — ideal for open
data.

## First-time setup

Run once, from the project root:

```bash
# 1. Initialize git
git init -b main
git add .
git status | head -30      # sanity check: nothing from raw/, leads/, or *.ndjson should appear
git commit -m "initial commit: escrutina.pt"

# 2. Create the GitHub repo (public for open civic-tech; use --private otherwise)
gh repo create escrutina.pt --public --source=. --remote=origin --push

# 3. Publish the data snapshot as a release
bash scripts/publish-data.sh
```

Step 3 uploads ~5 GB — run on a stable connection. Tag defaults to
`data-YYYY-MM-DD`; pass a custom tag as the first argument if you want.

## Subsequent workflow

**Pushing code/editorial changes.** Regular git:

```bash
git add findings/ src/ site/src/ docs/
git commit -m "..."
git push
```

**Publishing a new data snapshot** (after running the ingest pipeline
and regenerating `datasets/contratos/*.ndjson` or `raw/`):

```bash
bash scripts/publish-data.sh               # tag = data-YYYY-MM-DD
# or
bash scripts/publish-data.sh data-2026-q2  # custom tag
```

Each snapshot is a new release; previous snapshots stay accessible under
their tags, so the raw data is history-preserved even without LFS.

## Restoring data on a fresh clone

```bash
git clone git@github.com:YOU/escrutina.pt.git
cd escrutina.pt
bun install                           # code dependencies
bash scripts/fetch-data.sh            # pulls the latest release assets
# or: bash scripts/fetch-data.sh data-2026-04-23
```

`fetch-data.sh` reads your repo's remote to find the release, downloads
all assets into a temp dir, unpacks the tarballs into `raw/`, and places
the NDJSON files into `datasets/contratos/`.

The site builds without `raw/` or `datasets/contratos/*.ndjson` — only
`findings/` and `datasets/politicos/` are needed. Run `fetch-data.sh`
only if you want to re-run the ingest pipeline or do fresh analysis.

## Known edge cases

- **`raw-ept.tar.gz` approaches the 2 GB single-asset ceiling.** At time of
  writing it compresses to well under that, but if a future snapshot crosses
  it, split `raw/ept/` by holder-id prefix into multiple tarballs.
- **`gh release create` re-uploads all assets on re-run with the same tag.**
  Delete the tag first (`gh release delete TAG --yes`) if you want to
  replace a snapshot.
- **Public repo → public data.** Release assets on a public repo are
  unauthenticated URLs. If any ingest output must stay private, publish
  under a private repo (same scripts work) or keep it out of the release
  and store it elsewhere.
- **Bandwidth cost.** Release downloads are free from GitHub's side today,
  but if the project becomes popular and others run `fetch-data.sh`
  frequently, expect a soft rate-limit. Git LFS would cost money; releases
  don't.
