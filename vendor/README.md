# Vendored Minnex libraries

Packed with `pnpm pack` from `ZarK/minnex.core` up to commit `92452cc87c8b1f2b2eb474db57c63a9e1bed96ad` (2 January 2027; `tjalve-minnex-desktop-0.1.0.tgz` refreshed at `92452cc87c8b1f2b2eb474db57c63a9e1bed96ad`, unchanged sibling tarballs retained from earlier `minnex.core` commits), from built `dist/` outputs in each package. Replace them with the published packages when `minnex.core` publishes them.

| File | Package | License | SHA-256 |
|---|---|---|---|
| `tjalve-minnex-storage-1.0.0.tgz` | `@tjalve/minnex-storage` 1.0.0: folders, data folder rule, location warnings, folder size, app lock, cache markers, Electron folders, `storage-contract.json`, `MigrationSnapshot` whole-state pre-migration rollback | MIT | `26136d6a823950e8c4a8213dc08ddc0c7f99de12d3c9a8d9958f8ba92c37209d` |
| `tjalve-minnex-surfaces-0.1.0.tgz` | `@tjalve/minnex-surfaces` 0.1.0: capabilities, HTTP API, MCP, CLI, app record, `minnex-surfaces check` | MIT | `b7823e4a7ebce4fcbc720e823388238fdbe509b225ba9f7304da3995eabe3f86` |
| `tjalve-minnex-node-client-0.1.0.tgz` | `@tjalve/minnex-node-client` 0.1.0: the client of Minnex.Node, which `minnex-packs` builds on | MIT | `86177fe32f586201fc9ed410a04dc66fd65563c58932ca63ac536a990cfd9769` |
| `tjalve-minnex-packs-0.1.0.tgz` | `@tjalve/minnex-packs` 0.1.0: reading the shared pack store, and the layout writer under its lock | MIT | `37b0bb4ad87ce360baa8b8007662b1c9cf6e7bfbd909455a0fc7d25268e6023c` |
| `tjalve-minnex-desktop-0.1.0.tgz` | `@tjalve/minnex-desktop` 0.1.0: shared Minnex desktop shell, `root-2027-v1` Cold Root PQC trust anchor, unified signed `UpdateController`, zero-trust `security-policy`, `.prev` rollback, `minnex-pair-v2`, archive-mode carried services, and governance CLI | MIT | `e56b450c23d329e00a03c0a1de21b93960fff78d0547a7cd00ab813657815e6e` |

`pnpm-workspace.yaml` points internal `@tjalve/minnex-*` dependencies at the vendored tarballs.
