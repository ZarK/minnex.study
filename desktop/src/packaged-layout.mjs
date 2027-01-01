// Starter collection works whose reviewed `.names.json` files remain bundled offline
// inside the desktop installer so starter books work 100% offline. The remaining ~249
// non-starter `.names.json` files fetch on demand from minnexapp/study-packs when those
// books are downloaded, trimming ~133 MB from packaged installers.
export const STARTER_BUNDLED_WORK_NAME_FILES = Object.freeze([
  'arrian-anabasis-of-alexander.names.json',
  'beowulf.names.json',
  'eiriks-saga-rauda.names.json',
  'three-musketeers.names.json',
  'travels-of-marco-polo-yule.names.json',
])

export const EXCLUDED_REVIEWED_SOURCE_PATTERNS = Object.freeze([
  '!**/*.names.tei.xml',
  '!**/*.places.lpf.json',
  '!**/decisions.jsonl',
  '!work-names/**',
])

export const PACKAGED_RESOURCE_ENTRIES = Object.freeze([
  { from: '../server', to: 'server' },
  { from: '../dist', to: 'dist' },
  { from: '../reviewed-sources', to: 'reviewed-sources' },
  {
    from: '../reviewed-sources/work-names',
    to: 'reviewed-sources/work-names',
    requiredFiles: STARTER_BUNDLED_WORK_NAME_FILES,
  },
  { from: 'build/server-runtime/node_modules', to: 'node_modules' },
  {
    from: 'build/server-runtime',
    to: '.',
    requiredFiles: ['package.json', 'THIRD-PARTY-NOTICES.md', 'storage-contract.json'],
  },
])

export function packagedLayoutHasRequiredResources(entries) {
  if (!Array.isArray(entries)) return false
  return PACKAGED_RESOURCE_ENTRIES.every((required) => (
    entries.some((entry) => (
      entry?.from === required.from
      && entry?.to === required.to
      && (!required.requiredFiles || (
        Array.isArray(entry?.filter)
        && required.requiredFiles.every((file) => entry.filter.includes(file))
      ))
    ))
  ))
}

export function reviewedSourcesExcludesUnusedStandards(entries) {
  if (!Array.isArray(entries)) return false
  const reviewed = entries.find((entry) => entry?.to === 'reviewed-sources')
  if (!reviewed || !Array.isArray(reviewed.filter)) return false
  const workNames = entries.find((entry) => entry?.to === 'reviewed-sources/work-names')
  if (!workNames || !Array.isArray(workNames.filter)) return false
  return (
    EXCLUDED_REVIEWED_SOURCE_PATTERNS.every((pattern) => reviewed.filter.includes(pattern))
    && workNames.filter.length === STARTER_BUNDLED_WORK_NAME_FILES.length
    && STARTER_BUNDLED_WORK_NAME_FILES.every((file) => workNames.filter.includes(file))
  )
}
