import { useEffect, useRef, useState } from 'react'
import { air, type ProxyStatus, type WebsiteSample } from '@/platform/desktop/air'
import { preferences } from '@/shared/lib/preferences'

export type Website = { name: string; url: string }
export type Sample = WebsiteSample & { at: number; ms: number | null }
type History = Record<string, Sample[]>

export const defaults: Website[] = [
  { name: 'Google', url: 'https://www.google.com/generate_204' },
  { name: 'GitHub', url: 'https://github.com/robots.txt' },
  { name: 'YouTube', url: 'https://www.youtube.com/robots.txt' },
  { name: 'ChatGPT', url: 'https://chatgpt.com/robots.txt' },
  { name: 'Cloudflare', url: 'https://www.cloudflare.com/robots.txt' },
  { name: 'Wikipedia', url: 'https://en.wikipedia.org/robots.txt' },
  { name: 'Bing', url: 'https://www.bing.com/robots.txt' },
]
const sitesKey = 'air.monitoredWebsites'
const historyKey = 'air.websiteHistory.v1'
const intervalKey = 'air.websiteInterval'
export const intervals = [0, 5, 15, 30, 60]

export function websiteUrl(input: string) {
  try {
    const url = new URL(input.trim())
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.href.length > 2048) return
    url.hash = ''
    return url.href
  } catch { return }
}

function readWebsites(): Website[] {
  try {
    const data = JSON.parse(preferences.getItem(sitesKey) ?? 'null')
    if (Array.isArray(data)) return data.filter(site => typeof site?.name === 'string' && site.name.trim() && websiteUrl(site.url) === site.url)
  } catch { /* use the original services */ }
  return defaults
}

export function displayLatency(result: WebsiteSample) {
  if (result.failed) return null
  const times = [...result.reusedMs].sort((a, b) => a - b)
  if (!times.length) return result.firstMs
  const mid = Math.floor(times.length / 2)
  return Math.round((times[mid] + times[Math.floor((times.length - 1) / 2)]) / 2)
}

function readHistory(route: string): History {
  try {
    const cached = JSON.parse(localStorage.getItem(historyKey) ?? 'null')
    if (cached?.route === route && cached.history && typeof cached.history === 'object') return cached.history
  } catch { /* a missing cache does not affect the site list */ }
  return {}
}

export function useWebsiteMonitor(status: ProxyStatus) {
  const [sites, setSites] = useState(readWebsites)
  const [minutes, setMinutes] = useState(() => {
    const saved = Number(preferences.getItem(intervalKey))
    return intervals.includes(saved) ? saved : 0
  })
  const [history, setHistory] = useState<History>({})
  const [pending, setPending] = useState<string[]>([])
  const session = status.running && status.mode !== 'direct' ? status.sessionId : null
  const route = JSON.stringify([status.mode, status.target, status.outbound?.hops.map(h => h.id)])
  const siteRef = useRef(sites)
  const samples = useRef<History>({})
  const active = useRef(new Set<string>())
  const queue = useRef<string[]>([])
  const generation = useRef(0)

  function persist(next: History) {
    samples.current = next
    setHistory(next)
    try { localStorage.setItem(historyKey, JSON.stringify({ route, history: next })) } catch { /* optional cache */ }
  }

  function drain(version: number) {
    if (!session || version !== generation.current) return
    while (active.current.size < 2 && queue.current.length) {
      const url = queue.current.shift()!
      active.current.add(url)
      const save = (result: WebsiteSample) => {
        if (version !== generation.current || !siteRef.current.some(s => s.url === url)) return
        const sample = { ...result, ms: displayLatency(result), at: Date.now() }
        persist({ ...samples.current, [url]: [...(samples.current[url] ?? []), sample].slice(-16) })
      }
      void air.proxyConnectivity(session, url).then(save, () => save({
        firstMs: null, reusedMs: [], failed: true, timedOut: false, status: null,
      })).finally(() => {
        if (version !== generation.current) return
        active.current.delete(url)
        drain(version)
      })
    }
    setPending([...active.current, ...queue.current])
  }

  function test(url?: string) {
    if (!session) return
    const targets = url ? [url] : siteRef.current.map(site => site.url)
    for (const target of targets) {
      if (!active.current.has(target) && !queue.current.includes(target)) queue.current.push(target)
    }
    drain(generation.current)
  }

  useEffect(() => {
    active.current.clear()
    queue.current = []
    setPending([])
    samples.current = session ? readHistory(route) : {}
    setHistory(samples.current)
    if (!session) return
    // A manual test during startup already covers that site.
    const started = Date.now()
    const timer = window.setTimeout(() => {
      for (const { url } of siteRef.current) {
        if ((samples.current[url]?.at(-1)?.at ?? 0) < started) test(url)
      }
    }, 3000)
    return () => {
      generation.current++
      window.clearTimeout(timer)
    }
  }, [route, session])

  useEffect(() => {
    if (!session || !minutes) return
    const timer = window.setInterval(() => {
      if (!document.hidden && !active.current.size) test()
    }, minutes * 60_000)
    return () => window.clearInterval(timer)
  }, [minutes, route, session])

  function changeSites(next: Website[]) {
    siteRef.current = next
    setSites(next)
    preferences.setItem(sitesKey, JSON.stringify(next))
    const urls = new Set(next.map(site => site.url))
    queue.current = queue.current.filter(url => urls.has(url))
    setPending([...active.current, ...queue.current])
    if (session) persist(Object.fromEntries(Object.entries(samples.current).filter(([url]) => urls.has(url))))
  }

  function changeInterval(value: number) {
    preferences.setItem(intervalKey, String(value))
    setMinutes(value)
  }

  return { sites, history, pending, enabled: Boolean(session), test, changeSites, minutes, changeInterval }
}

export type WebsiteMonitor = ReturnType<typeof useWebsiteMonitor>
