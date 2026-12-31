// The CSP build of maplibre-gl ships the same runtime API as the main bundle but without any
// eval/blob-worker construction, and the package publishes typings only for the main entry.
// This declaration points the csp entry at those typings so WorldMap can import the CSP bundle
// without losing type coverage.

declare module 'maplibre-gl/dist/maplibre-gl-csp' {
  import maplibregl from 'maplibre-gl'

  export * from 'maplibre-gl'
  export default maplibregl
}
