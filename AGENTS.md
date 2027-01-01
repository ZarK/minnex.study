# Repository guidelines for Minnex Study

## Supply chain governance (`supply-chain-guard` `v2.0.1`)

- Follow `supply-chain-guard` (`v2.0.1`) for every dependency, lockfile, script, or GitHub Actions change.
- Keep `.npmrc` hardened (`save-exact=true`, `ignore-scripts=true`, `fund=false`, `audit=true`, `min-release-age=7`, `allow-git=none`, `allow-remote=none`).
- Keep `pnpm-workspace.yaml` hardened (`minimumReleaseAge: 10080`, `minimumReleaseAgeStrict: true`, `trustPolicy: no-downgrade`, `blockExoticSubdeps: true`, `strictDepBuilds: true`, `verifyDepsBeforeRun: error`) and pin exact versions.
- Every GitHub Actions `uses:` reference must pin an immutable 40-character commit SHA.
- Temporary entries in `minimumReleaseAgeExclude` (other than `@tjalve/*`) require `# expires: YYYY-MM-DD (<advisory-id>)` within 30 days and must be pruned once expired.
- Run `minnex-desktop dep-check`, `minnex-desktop release-check`, `minnex-licenses check`, and `gitleaks` before shipping changes.

## Storage and test safety

- Redirect all test runs to isolated scratch directories (`MINNEX_HOME`, `MINNEX_LOCAL_ROOT`, `MINNEX_APPS_DIR`, `MINNEX_PACKS_DIR`, `MINNEX_SERVICES_DIR`); never touch `~/Minnex/*`, `~/Library/Application Support/Minnex/*`, `/Applications/*`, `1Password`, or `~/.minnex-signing`.
- Keep `storage-contract.json` accurate for every irreplaceable user file under `~/Minnex/Study` and exclude caches, packs, logs, and `.backups/**`.
- Whenever a release increments any schema version in `storage-contract.json`, declare `category: "migration"` in `releases/v<version>.json` so pre-migration snapshots and `.prev` binary rollback run cleanly.

## Commits and PR hygiene

- SSH-sign commits (`git commit -S`) and write calm, factual copy without em-dashes or hype wording.
