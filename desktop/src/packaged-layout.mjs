export const EXCLUDED_REVIEWED_SOURCE_PATTERNS = Object.freeze([
  '!**/*.names.tei.xml',
  '!**/*.places.lpf.json',
  '!**/decisions.jsonl',
])

export const PACKAGED_RESOURCE_ENTRIES = Object.freeze([
  { from: '../server', to: 'server' },
  { from: '../dist', to: 'dist' },
  { from: '../reviewed-sources', to: 'reviewed-sources' },
  { from: 'build/server-runtime/node_modules', to: 'node_modules' },
  { from: 'build/server-runtime', to: '.', requiredFiles: ['package.json', 'THIRD-PARTY-NOTICES.md'] },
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
  return EXCLUDED_REVIEWED_SOURCE_PATTERNS.every((pattern) => reviewed.filter.includes(pattern))
}
