# Vendored Minnex libraries

Packed with `pnpm pack` from `ZarK/minnex.core` at commit `b68f263cf090a02c93e8c09350697e2d7f82add7` (1 January 2027), from built `dist/` outputs in each package. Replace them with the published packages when `minnex.core` publishes them.

| File | Package | License | SHA-256 |
|---|---|---|---|
| `tjalve-minnex-storage-1.0.0.tgz` | `@tjalve/minnex-storage` 1.0.0: folders, data folder rule, location warnings, folder size, app lock, cache markers, Electron folders, `storage-contract.json`, `MigrationSnapshot` pre-migration rollback | MIT | `78791d76d507620faae3a84bdd9c431acdb7d064fefa3a791712cf737ba715bc` |
| `tjalve-minnex-surfaces-0.1.0.tgz` | `@tjalve/minnex-surfaces` 0.1.0: capabilities, HTTP API, MCP, CLI, app record, `minnex-surfaces check` | MIT | `b7823e4a7ebce4fcbc720e823388238fdbe509b225ba9f7304da3995eabe3f86` |
| `tjalve-minnex-node-client-0.1.0.tgz` | `@tjalve/minnex-node-client` 0.1.0: the client of Minnex.Node, which `minnex-packs` builds on | MIT | `9cef93a53a4aff88544f996f28b74bb5229cddafcabd6733d12fe3a4e65a370d` |
| `tjalve-minnex-packs-0.1.0.tgz` | `@tjalve/minnex-packs` 0.1.0: reading the shared pack store, and the layout writer under its lock | MIT | `37b0bb4ad87ce360baa8b8007662b1c9cf6e7bfbd909455a0fc7d25268e6023c` |
| `tjalve-minnex-desktop-0.1.0.tgz` | `@tjalve/minnex-desktop` 0.1.0: shared Minnex desktop shell, `root-2027-v1` Cold Root PQC trust anchor, 5-category `UpdateController`, `.prev` rollback, `minnex-pair-v2`, archive-mode carried services, and governance CLI | MIT | `8d307e0b6ef19b2f796f693d244d5aaee10fc27016232559fa17dcde503e0609` |

`pnpm-workspace.yaml` points internal `@tjalve/minnex-*` dependencies at the vendored tarballs.
