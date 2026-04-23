# site/

Astro static site for corrupto.pt. Renders the committed datasets and
findings into a browsable public surface.

## Architecture

- **Astro 6**, static output (SSG), Bun runtime.
- **Zero database.** All pages are pre-rendered at build time from
  `../datasets/` and `../findings/`.
- **Client-side search** only on `/politicos` (~6.9k entries) — name-token
  filter in an inline script. No Fuse/Lunr dependency.
- **No CSS framework.** Single `src/styles/globals.css`, ~200 lines.
- **Typography**: system stack; one accent color for the disclaimer line.

## Data contract

`src/lib/data.ts` reads JSON at build time:

- `../datasets/politicos/entries/*.json` — one Politico record per file
- `../findings/*.json` — one Finding record per file
- `../datasets/parlamento/index.json` — legislature counts
- `../datasets/contratos/index.json` — per-year contract counts

Paths resolve via `resolve(process.cwd(), "..")`. Astro must be launched
from this directory. (Don't use `import.meta.url` — Vite bundles `data.ts`
into `dist/.prerender/chunks/` at build time, breaking relative paths.)

## Routes

```
/                              home — corpus stats + latest findings
/findings                      list of all findings
/findings/<findingId>          one finding: declarations + contracts + parlamento
/politicos                     searchable directory of ~6,900 titulares
/politicos/<holderId>          per-titular: declarations + linked findings
/about                         methodology + legal posture
```

## Run

```bash
bun run dev     # http://localhost:4321/
bun run build   # → dist/  (~4s, ~6,900 static pages, ~76 MB)
bun run preview # serve dist/
```

## Deploy

Fully static — any host works: Cloudflare Pages, Vercel, Netlify, GitHub
Pages, S3+CloudFront. The `dist/` directory is self-contained.

Set the `site` option in `astro.config.mjs` if the final URL differs from
`https://corrupto.pt`.

## Adding a finding to the site

Nothing to do inside `site/` — new findings committed to
`../findings/<slug>.json` appear automatically on the next build. They
show up on `/findings` and are linked from the relevant
`/politicos/<holderId>` page.
