import { Worker } from 'node:worker_threads'

import { ResourceValidationError } from './validators.mjs'

const workerUrl = new URL('./resource-validation-worker.mjs', import.meta.url)

export function validateResourceInWorker(resource, assetPaths) {
  return new Promise((resolve, reject) => {
    // A worker `error` event can precede `exit`. Retain the outcome until exit so callers
    // that await validation also receive a strict handle-release barrier before an
    // installed SQLite pack can be replaced or removed on Windows.
    let message = null
    let workerError = null
    const worker = new Worker(workerUrl, {
      workerData: {
        resource,
        assetPaths: [...assetPaths],
      },
    })

    worker.once('message', (result) => { message = result })
    worker.once('error', (error) => {
      workerError = error
    })
    worker.once('exit', (code) => {
      if (workerError) {
        reject(workerError)
        return
      }
      if (message?.ok) {
        resolve(message.validation)
        return
      }
      if (message) {
        reject(reconstructWorkerError(message.error))
        return
      }
      if (code !== 0) {
        reject(new Error(`Resource validation worker exited with code ${code}.`))
        return
      }
      reject(new Error('Resource validation worker exited without a result.'))
    })
  })
}

function reconstructWorkerError(record) {
  if (record?.name === 'ResourceValidationError' && typeof record.code === 'string') {
    const error = new ResourceValidationError(record.code, record.message, record.details)
    if (record.stack) error.stack = record.stack
    return error
  }
  const error = new Error(record?.message ?? 'Resource validation failed.')
  if (record?.resourceFailure) error.resourceFailure = record.resourceFailure
  if (record?.stack) error.stack = record.stack
  return error
}
