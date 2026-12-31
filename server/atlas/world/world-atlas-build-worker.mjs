import { parentPort, workerData } from 'node:worker_threads'

import { buildWorldAtlasIndex } from './world-atlas-builder.mjs'

// Worker-thread entry for the world atlas index build, so multi-minute
// ingestion never blocks the main server thread. Progress and results flow
// back as messages; a thrown error is reported rather than crashing silently.
try {
  const result = await buildWorldAtlasIndex({
    assetPaths: workerData.assetPaths,
    assetHashes: workerData.assetHashes,
    temporaryDatabasePath: workerData.temporaryDatabasePath,
    fingerprint: workerData.fingerprint,
    onProgress: (progress) => parentPort.postMessage({ type: 'progress', progress }),
  })
  parentPort.postMessage({ type: 'result', result })
} catch (error) {
  parentPort.postMessage({
    type: 'error',
    message: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  })
}
