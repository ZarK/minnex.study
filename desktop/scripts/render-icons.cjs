const { spawnSync } = require('node:child_process')
const { join } = require('node:path')

const repoRoot = join(__dirname, '..', '..')
const result = spawnSync(process.execPath, [join(repoRoot, 'scripts', 'export-brand-icons.mjs')], {
  cwd: repoRoot,
  stdio: 'inherit',
  windowsHide: true,
})
process.exit(result.status ?? 1)
