# @openpreview/site

Docs and playground for OpenPreview: Next.js (static export) with Fumadocs for the docs and shadcn/ui (Base UI) for the playground, sharing one set of design tokens in `app/global.css`.

```bash
npm run dev:site      # from the repo root: http://localhost:5300
npm run build:site    # static site in apps/site/out
```

- Docs pages: `content/docs/**/*.mdx`. Use `<LiveExample file="report.docx" />` to embed the real viewer on a sample.
- `scripts/copy-assets.mjs` copies the pdf.js assets and the demo's sample files into `public/` before dev and build.
- The site uses the built `@openpreview/react` (its `dist`), as an app installing it from npm would, so build the packages first.
- Deploying: see `docs/RELEASING.md`.
