# Vendored Minnex libraries

Packed with `pnpm pack` from `ZarK/minnex.core` at commit `f28e9a7` (25 December 2026), from built `dist/` outputs in each package. Replace them with the published packages when `minnex.core` publishes them.

| File | Package | License | SHA-256 |
|---|---|---|---|
| `tjalve-minnex-storage-1.0.0.tgz` | `@tjalve/minnex-storage` 1.0.0: folders, the data folder rule, location warnings, folder size, the app lock, cache markers, Electron folders | MIT | `57f65a3232708d4d9944d33049a2433aa879ad996f50f98ad8a9932b85bf549a` |
| `tjalve-minnex-surfaces-0.1.0.tgz` | `@tjalve/minnex-surfaces` 0.1.0: capabilities, HTTP API, MCP, CLI, app record, `minnex-surfaces check` | MIT | `b7823e4a7ebce4fcbc720e823388238fdbe509b225ba9f7304da3995eabe3f86` |
| `tjalve-minnex-node-client-0.1.0.tgz` | `@tjalve/minnex-node-client` 0.1.0: the client of Minnex.Node, which `minnex-packs` builds on | MIT | `9cef93a53a4aff88544f996f28b74bb5229cddafcabd6733d12fe3a4e65a370d` |
| `tjalve-minnex-packs-0.1.0.tgz` | `@tjalve/minnex-packs` 0.1.0: reading the shared pack store, and the layout writer under its lock | MIT | `37b0bb4ad87ce360baa8b8007662b1c9cf6e7bfbd909455a0fc7d25268e6023c` |
| `tjalve-minnex-desktop-0.1.0.tgz` | `@tjalve/minnex-desktop` 0.1.0: shared Minnex desktop shell, electron-builder base config, carried services staging, crash/About/starting screens, and release CLI | MIT | `83eda46631a9d30adcf1fa5fdb95f8506fcbee7734e8adf79808a337476711a4` |

`pnpm-workspace.yaml` points internal `@tjalve/minnex-*` dependencies at the vendored tarballs.
