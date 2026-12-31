# Contributing to Minnex Study

Thank you for your interest in contributing to Minnex Study.

## Ways to Contribute

- **Suggest or package a public-domain work:** Read [docs/contributing-corpus.md](docs/contributing-corpus.md) for the Norway/EU Life+70 licensing rules and use the **Suggest a public-domain work** issue template.
- **Create local books or publisher packs:** Read [docs/creating-packs-and-worlds.md](docs/creating-packs-and-worlds.md) for open JSON schemas (`minnex.study-corpus/1`, `minnex.work-names/4`, and `minnex.catalog/1`).
- **Report bugs or submit pull requests:** Open an issue or pull request on [ZarK/minnex.study](https://github.com/ZarK/minnex.study). For security vulnerabilities, follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

## Local Development Setup

Prerequisites:

- Node.js 22.13.0 or newer
- pnpm 11.13.1

Install dependencies and run the local server:

```bash
pnpm install
pnpm dev
```

Before opening a pull request, run the full verification suite:

```bash
pnpm typecheck
pnpm run desktop:typecheck
pnpm test
pnpm build
```

All tests run against isolated scratch directories (`tests/scratch-homes.mjs`) and must never read or modify real user directories under `~/Minnex`.

## Supply-Chain and Authenticity Standards

- **Pinned dependencies:** Keep dependency versions exact. Lifecycle scripts are disabled in `.npmrc` (`ignore-scripts=true`), and pnpm enforces a 14-day minimum release age (`pnpm-workspace.yaml`).
- **Zero-excerpt names packs:** `minnex.work-names/4` packs store entity names, canonical identities, unit addresses, coordinates, and numeric sentence indices only, never copied prose sentences or quotes.
- **Authentic sources:** Historical borders, settlements, lineages, and texts must cite verifiable open or public-domain sources with clean rights (no Non-Commercial or No-Derivatives terms in the official catalog).

## Licensing

By contributing code or documentation to Minnex Study, you agree that your contributions will be licensed under the [GNU Affero General Public License v3.0 or later](LICENSE) (`AGPL-3.0-or-later`).
