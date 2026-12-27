import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const root = resolve(import.meta.dirname, '..')
const vite = await createServer({
  root, configFile: false, resolve: { alias: { '@': resolve(root, 'src') } },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true }, logLevel: 'silent',
})
after(() => vite.close())
const { appendTelemetry } = await vite.ssrLoadModule('/src/features/proxy/useProxy.ts')
const { chainIsActive } = await vite.ssrLoadModule('/src/features/chains/ChainInspector.tsx')
const { latencyTone } = await vite.ssrLoadModule('/src/shared/ui/NodeLatencyButton.tsx')

const { summarizeStability } = await vite.ssrLoadModule('/src/features/nodes/StabilityDialog.tsx')
const { displayLatency, websiteUrl } = await vite.ssrLoadModule('/src/features/home/useWebsiteMonitor.ts')
const { subscriptionQuotaState } = await vite.ssrLoadModule('/src/features/home/SubscriptionCard.tsx')

test('only the running chain with the same ordered hops exposes pause', () => {
  const hops = ['one', 'two']
  const status = { running: true, mode: 'rule', target: { kind: 'chain', id: 'a', hops } }
  assert.equal(chainIsActive(status, 'a', hops), true)
  assert.equal(chainIsActive(status, 'b', hops), false)
  assert.equal(chainIsActive(status, 'a', [...hops].reverse()), false)
  assert.equal(chainIsActive({ ...status, running: false }, 'a', hops), false)
  assert.equal(chainIsActive({ ...status, mode: 'direct' }, 'a', hops), false)
  assert.equal(chainIsActive({ ...status, target: { kind: 'node', id: 'one' } }, 'a', hops), false)
  assert.equal(chainIsActive({ ...status, target: { kind: 'chain', hops } }, '', hops), true)
})

test('chain and single-node latency use the same boundaries', () => {
  assert.deepEqual([74, 500, 501, 999, 1000].map(latencyTone), ['success', 'success', 'warning', 'warning', 'danger'])
})

test('website monitoring separates connection setup from reuse and preserves failures', () => {
  const sample = { firstMs: 2800, reusedMs: [1090, 310, 306], failed: false }
  assert.equal(displayLatency(sample), 310)
  assert.equal(displayLatency({ ...sample, reusedMs: [100, 140] }), 120)
  assert.equal(displayLatency({ ...sample, reusedMs: [] }), 2800)
  assert.equal(displayLatency({ ...sample, failed: true }), null)
  assert.equal(websiteUrl('https://example.com/check#test'), 'https://example.com/check')
  for (const url of ['javascript:alert(1)', 'file:///C:/test', 'https://user:pw@example.com/']) {
    assert.equal(websiteUrl(url), undefined)
  }
})

test('subscription cards distinguish absent, unmetered, low and exhausted quotas', () => {
  const quota = (download, total) => subscriptionQuotaState({ details: { usage: { upload: 10, download, total } } })
  assert.equal(subscriptionQuotaState({}), undefined)
  assert.equal(quota(30, 0).hasTotal, false)
  assert.equal(quota(75, 100).low, true)
  assert.equal(quota(95, 100).remaining, 0)
  assert.equal(quota(95, 100).exhausted, true)
})

test('stability distinguishes new sockets, reuse, failed requests and insufficient samples', () => {
  const cold = ms => ({ ms, reused: false })
  const warm = ms => ({ ms, reused: true })
  const timeout = { ms: null, reused: null, timeout: true }
  assert.deepEqual(summarizeStability([cold(900), warm(140), warm(100), timeout, cold(500), warm(60), warm(300), { ms: null }]), {
    rate: '75%', timeouts: 1, cold: 700, warm: 120, variation: 140, warmPeak: 300, peak: 900,
  })
  assert.deepEqual(summarizeStability([timeout]), {
    rate: '0%', timeouts: 1, cold: '—', warm: '—', variation: '—', warmPeak: '—', peak: '—',
  })
  assert.equal(summarizeStability([cold(2000), warm(50)]).variation, '—')
})

const row = { id: 'a', app: 'App', appIconKey: 'icon', target: 'example.test:443', closed: false }
const packet = { sessionId: 'one', sampledAt: 100, revision: 1, stale: false, uploadRate: 1, downloadRate: 2,
  connections: [row], connectionLogs: [], logOrder: ['a'], appIcons: { icon: 'png' } }

test('closed rows keep attribution and icons across deltas, eviction and same-tick clear', () => {
  const active = appendTelemetry(undefined, packet)
  const closed = { ...row, closed: true }
  const next = { ...packet, connections: [], sampledAt: 200, revision: 2, connectionLogs: [closed], appIcons: {} }
  const history = appendTelemetry(active, next)
  assert.deepEqual(history.connectionLogs, [closed])
  assert.deepEqual(history.appIcons, { icon: 'png' })
  const unchanged = appendTelemetry(history, { ...next, revision: 3, sampledAt: 300, connectionLogs: [] })
  assert.equal(unchanged.connectionLogs[0], history.connectionLogs[0])
  const clear = appendTelemetry(unchanged, { ...next, sampledAt: 300, revision: 4, connectionLogs: [], logOrder: [] })
  assert.deepEqual(clear.connectionLogs, [])
  assert.deepEqual(clear.appIcons, {})
  assert.equal(clear.uploadHistory, unchanged.uploadHistory)
})

test('a new session resets history and an incomplete delta requires a fresh snapshot', () => {
  const previous = appendTelemetry(undefined, packet)
  const next = appendTelemetry(previous, { ...packet, sessionId: 'two', logOrder: [], connections: [], appIcons: {} })
  assert.deepEqual(next.connectionLogs, [])
  assert.equal(next.uploadHistory.length, 1)
  assert.throws(() => appendTelemetry(undefined, { ...packet, connections: [] }), /Incomplete connection history/)
  const full = appendTelemetry(undefined, { ...packet, logOrder: undefined, connectionLogs: [row] })
  assert.deepEqual(full.connectionLogs, [row])
})
