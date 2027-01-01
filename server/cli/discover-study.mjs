// Discovers a running Minnex Study server from its app record, passing the explicit
// apps folder and tolerating Linux VM `/proc/stat` btime clock skew by verifying that
// the recorded PID is alive and that GET <url>/health answers 200 { status: "ok", app: "study" }.

import { discover, localRequest } from '@tjalve/minnex-surfaces'

function defaultIsPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM means the process exists under another uid/namespace boundary.
    return error?.code === 'EPERM'
  }
}

export async function discoverRunningStudy({
  apps,
  discoverImpl = discover,
  isPidAlive = defaultIsPidAlive,
  requestImpl = localRequest,
  timeoutMs = 2_000,
} = {}) {
  const found = await discoverImpl('study', apps ? { apps } : {}).catch(() => null)
  if (!found) return null
  if (found.state === 'running') return found

  // On resumed Linux cloud VMs, `/proc/stat` btime can drift across suspend/resume,
  // making minnex-surfaces treat a live running app as `stale` ("The process <pid> is gone...").
  // Confirm liveness directly via kill(pid, 0) + GET /health before treating it as dead.
  const running = found.record?.running
  if (found.state === 'stopped' && found.stale && running?.pid && running?.url) {
    if (!isPidAlive(running.pid)) return null
    try {
      const answer = await requestImpl(`${running.url}/health`, { timeoutMs })
      if (answer.status !== 200) return null
      const health = JSON.parse(answer.text)
      if (health?.status === 'ok' && health?.app === 'study') {
        return { app: 'study', state: 'running', record: found.record }
      }
    } catch {
      return null
    }
  }
  return null
}
