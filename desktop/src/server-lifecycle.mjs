// Confirmed utility-process shutdown and stale-child exit isolation for Minnex Study
// (M-zero-trust-capabilities-and-lifecycle §9.2, Pre-release Review Finding 9).

export const DEFAULT_GRACE_TIMEOUT_MS = 5_000
export const DEFAULT_KILL_CONFIRM_TIMEOUT_MS = 5_000
export const SERVER_STOP_UNCONFIRMED_CODE = 'server_stop_unconfirmed'

/**
 * Manages the active Study server utility process with confirmed shutdown semantics:
 * 1. Concurrent `stopServer()` callers await the exact same in-progress shutdown promise.
 * 2. The active child reference is retained until its actual `'exit'` event fires.
 * 3. Sends `{ type: 'stop' }`; if `postMessage` throws synchronously, immediately enters
 *    the `kill()` + bounded exit-confirmation wait without resolving early.
 * 4. If graceful stop times out after `graceTimeoutMs`, calls `kill()` and waits up to
 *    `killConfirmTimeoutMs` for `'exit'`.
 * 5. If `'exit'` still does not fire, resolves `{ stopped: false, code: 'server_stop_unconfirmed' }`
 *    so restart and installer flows can block starting a second writer on the data folder.
 * 6. Late `'exit'` events from superseded children never clear or crash the active child.
 */
export function createServerProcessLifecycle({
  graceTimeoutMs = DEFAULT_GRACE_TIMEOUT_MS,
  killConfirmTimeoutMs = DEFAULT_KILL_CONFIRM_TIMEOUT_MS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  log = () => {},
} = {}) {
  let serverProcess = null
  let activeStopChild = null
  let activeStopPromise = null
  const exitedChildren = new WeakMap()
  const intentionalStops = new WeakSet()

  function getActiveServer() {
    return serverProcess
  }

  function hasActiveServer() {
    return serverProcess !== null
  }

  function isCurrent(child) {
    return child !== null && serverProcess === child
  }

  function attach(child, { onUnexpectedExit = null } = {}) {
    serverProcess = child
    child.once('exit', (code) => {
      const normalizedCode = code ?? null
      exitedChildren.set(child, { exitCode: normalizedCode })
      if (activeStopChild === child) {
        activeStopChild = null
        activeStopPromise = null
      }
      // Stale old-child exit isolation: never clear or crash a newer replacement server.
      if (serverProcess !== child) return
      serverProcess = null
      if (intentionalStops.has(child)) return
      onUnexpectedExit?.(normalizedCode, child)
    })
    return child
  }

  function stopServer() {
    if (activeStopPromise && activeStopChild !== null && (serverProcess === activeStopChild || serverProcess === null)) {
      return activeStopPromise
    }

    const child = serverProcess
    if (!child) {
      return Promise.resolve({
        stopped: true,
        forced: false,
        exitCode: null,
        alreadyStopped: true,
      })
    }

    if (exitedChildren.has(child)) {
      const { exitCode } = exitedChildren.get(child)
      if (serverProcess === child) serverProcess = null
      return Promise.resolve({
        stopped: true,
        forced: false,
        exitCode,
      })
    }

    intentionalStops.add(child)
    activeStopChild = child

    const promise = new Promise((resolveStop) => {
      let settled = false
      let forced = false
      let graceTimer = null
      let killTimer = null

      const clearTimers = () => {
        if (graceTimer !== null) {
          clearTimer(graceTimer)
          graceTimer = null
        }
        if (killTimer !== null) {
          clearTimer(killTimer)
          killTimer = null
        }
      }

      const finish = (result) => {
        if (settled) return
        settled = true
        clearTimers()
        child.off?.('exit', onExit)
        if (activeStopChild === child) {
          activeStopChild = null
          activeStopPromise = null
        }
        resolveStop(result)
      }

      const onExit = (code) => {
        const normalizedCode = code ?? null
        exitedChildren.set(child, { exitCode: normalizedCode })
        if (serverProcess === child) serverProcess = null
        finish({
          stopped: true,
          forced,
          exitCode: normalizedCode,
        })
      }

      const enterKillPhase = (reason) => {
        if (settled) return
        if (graceTimer !== null) {
          clearTimer(graceTimer)
          graceTimer = null
        }
        forced = true
        log(`Forcing study server termination (${reason}).`)
        try {
          child.kill()
        } catch (error) {
          log(`Study server kill() failed: ${error instanceof Error ? error.message : String(error)}`)
          if (exitedChildren.has(child)) {
            const { exitCode } = exitedChildren.get(child)
            if (serverProcess === child) serverProcess = null
            finish({ stopped: true, forced: true, exitCode })
            return
          }
        }
        killTimer = setTimer(() => {
          killTimer = null
          if (settled) return
          if (exitedChildren.has(child)) {
            const { exitCode } = exitedChildren.get(child)
            if (serverProcess === child) serverProcess = null
            finish({ stopped: true, forced: true, exitCode })
            return
          }
          // Retain serverProcess === child because exit has not been confirmed yet.
          finish({
            stopped: false,
            forced: true,
            exitCode: null,
            code: SERVER_STOP_UNCONFIRMED_CODE,
            message: 'The study server did not confirm exit before the shutdown deadline.',
          })
        }, killConfirmTimeoutMs)
        killTimer?.unref?.()
      }

      child.once('exit', onExit)

      if (exitedChildren.has(child)) {
        onExit(exitedChildren.get(child).exitCode)
        return
      }

      let postMessageFailed = false
      try {
        child.postMessage({ type: 'stop' })
      } catch (error) {
        postMessageFailed = true
        log(`Study server stop message failed: ${error instanceof Error ? error.message : String(error)}`)
      }

      if (postMessageFailed) {
        enterKillPhase('stop-message-threw')
        return
      }

      graceTimer = setTimer(() => {
        graceTimer = null
        enterKillPhase('grace-timeout')
      }, graceTimeoutMs)
      graceTimer?.unref?.()
    })

    activeStopPromise = promise
    return promise
  }

  return {
    attach,
    getActiveServer,
    hasActiveServer,
    isCurrent,
    stopServer,
  }
}
