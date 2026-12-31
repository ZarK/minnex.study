import { parentPort, workerData } from 'node:worker_threads'

import { validateResource } from './validators.mjs'

if (!parentPort) throw new Error('Resource validation must run inside a worker thread.')

try {
  const validation = await validateResource(workerData.resource, new Map(workerData.assetPaths))
  parentPort.postMessage({ ok: true, validation })
} catch (error) {
  parentPort.postMessage({
    ok: false,
    error: {
      name: error?.name ?? 'Error',
      code: error?.code ?? null,
      message: error instanceof Error ? error.message : String(error),
      details: error?.details ?? {},
      resourceFailure: error?.resourceFailure ?? null,
      stack: error?.stack ?? null,
    },
  })
} finally {
  parentPort.close()
}
