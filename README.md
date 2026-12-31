# Minnex Study

Minnex Study is a local-first application for reading historical texts and exploring human history in context. It combines reading, highlights, notes, timelines, royal and civic lineages, relationship graphs, and a worldwide historical atlas spanning roughly 10,000 BCE to the present.

The atlas is global by design. Asian, African, European, North American, Central American, Caribbean, South American, Oceanian, and Mediterranean histories are equally first-class. Authentic historical and geographic sources power the experience while keeping your data local and offline-capable.

## Repository Layout

- `server/`: local HTTP server, corpus adapters, historical atlas, lineage, search, notes, pack tools, and `@tjalve/minnex-surfaces` API
- `bin/minnex-study.mjs`: CLI and stdio MCP server
- `desktop/`: Electron desktop shell, icons, and packaging configuration
- `src/components/`: reusable primitives, layout components, and study-domain components
- `src/screens/`: composed product workspaces
- `reviewed-sources/`: reviewed manifests, crosswalks, and zero-excerpt work-name indexes
- `docs/`: public guides for [contributing public-domain works](docs/contributing-corpus.md) and [creating local books and publisher packs](docs/creating-packs-and-worlds.md)

## Development

Prerequisites: Node.js 22.13.0 or newer and pnpm 11.13.1.

```bash
pnpm install
pnpm dev
```

Dependency versions are exact, lifecycle scripts are disabled in `.npmrc`, and pnpm enforces a 14-day minimum release age (`pnpm-workspace.yaml`).

The server lets the OS choose its port and prints the address. Set `PORT` only for development. Study's pages require a local sign-in cookie: the desktop app sets it automatically, and in a browser you sign in with `pnpm cli open` (or `pnpm cli open --print-url` for a one-time link to paste into another browser).

To run the desktop shell during development:

```bash
pnpm run electron:install
pnpm run desktop:dev
```

## Where Study Keeps Your Files

Study follows the Minnex storage contract (`contracts/storage.md` in [ZarK/minnex.core](https://github.com/ZarK/minnex.core)):

| What | Where |
| --- | --- |
| Your notes, highlights, collections, study lists, reading state, UI preferences, and saved offline map areas | `~/Minnex/Study` (back it up with your own tool; Study makes no backups) |
| Installed packs (shared with Minnex apps) | The Minnex pack store (`MINNEX_PACKS_DIR`, or the OS default pack store folder) |
| Derived indexes and map tiles (at most 2 GB, least recently used first) | The OS cache folder: `%LOCALAPPDATA%\Minnex\Study\Cache`, `~/Library/Caches/Minnex/Study`, or `$XDG_CACHE_HOME/minnex/study` |
| The app lock, launch token, and desktop browser profile | The OS state folder: `%LOCALAPPDATA%\Minnex\Study\State`, `~/Library/Application Support/Minnex/Study`, or `$XDG_STATE_HOME/minnex/study/state` |

Set `MINNEX_STUDY_HOME` to choose a different data folder, or `MINNEX_HOME` to choose a different Minnex root (for isolated runs). A chosen data folder that is missing stops Study instead of starting empty. One Study instance runs per data folder.

## CLI, HTTP API, and MCP

Every Study operation an agent or script can use is defined as a capability (`server/surfaces/capabilities.mjs`) and exposed over HTTP, CLI, and MCP via `@tjalve/minnex-surfaces`:

```bash
node bin/minnex-study.mjs capabilities          # list capabilities, study.<noun>.<verb>
node bin/minnex-study.mjs call study.corpora.list '{"query":"Odyssey"}'
node bin/minnex-study.mjs mcp                   # stdio MCP server; tools are study_<noun>_<verb>
node bin/minnex-study.mjs open                  # opens Study in the browser; runs until Ctrl+C if closed
node bin/minnex-study.mjs doctor
```

A running Study writes its app record (`<apps>/study.json`, overridable with `MINNEX_APPS_DIR`) and serves `GET /health` and `/api/v1` on `127.0.0.1` authenticated with the token named in that record. When Study is not already running, `minnex-study call` starts a server for the call, and `minnex-study mcp` starts one that stops after 20 seconds without a call (`MINNEX_STUDY_MCP_IDLE_MS`) so the desktop app can open the data folder cleanly. Resources are installed only by a long-running Study session (the desktop app or `minnex-study open`).

## Verification

```bash
pnpm typecheck
pnpm run desktop:typecheck
pnpm test
pnpm build
```

## Contributing

Contributions of bug fixes, atlas improvements, public-domain texts, and open packs are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md), [docs/contributing-corpus.md](docs/contributing-corpus.md), and [docs/creating-packs-and-worlds.md](docs/creating-packs-and-worlds.md).

## Privacy and Security

- Privacy: [PRIVACY.md](PRIVACY.md)
- Security: [SECURITY.md](SECURITY.md)

## License

Minnex Study is licensed under the [GNU Affero General Public License v3.0 or later](LICENSE) (`AGPL-3.0-or-later`). See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) for data and library attributions.

For commercial licensing inquiries (for organizations that cannot use AGPL-3.0 or commercial use of Minnex-trained models), contact [licensing@minnex.app](mailto:licensing@minnex.app).
