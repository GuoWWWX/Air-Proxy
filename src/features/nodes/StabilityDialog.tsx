import { useEffect, useRef, useState } from 'react'
import { air, type NodeRecord, type StabilitySample } from '@/platform/desktop/air'
import { tr } from '@/shared/i18n/messages'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/ui/dialog'
import { FlagText } from '@/shared/ui/FlagText'
import { cn } from '@/shared/lib/utils'

function median(values: number[]) {
  if (!values.length) return '—'
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return Math.round((sorted[mid] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2)
}

export function summarizeStability(samples: StabilitySample[]) {
  const delays = (reused?: boolean) => samples.flatMap(s =>
    s.ms != null && (reused === undefined || s.reused === reused) ? [s.ms] : [])
  const success = delays()
  const changes: number[] = []
  for (const [i, s] of samples.entries()) {
    const prev = samples[i - 1]
    if (s.reused && prev?.reused && s.ms != null && prev.ms != null) changes.push(Math.abs(s.ms - prev.ms))
  }
  const variation = changes.length ? Math.round(changes.reduce((sum, n) => sum + n, 0) / changes.length) : '—'
  const reused = delays(true)
  return {
    rate: samples.length ? Math.round(success.length * 100 / samples.length) + '%' : '—',
    timeouts: samples.filter(s => s.timeout).length,
    cold: median(delays(false)),
    warm: median(reused),
    variation,
    warmPeak: reused.length ? Math.max(...reused) : '—',
    peak: success.length ? Math.max(...success) : '—',
  }
}

function Summary({ samples }: { samples: StabilitySample[] }) {
  const stats = summarizeStability(samples)
  return <>
    <div className="grid grid-cols-7 gap-1 text-center text-xs">
      {[
        [tr('成功率'), stats.rate],
        [tr('超时'), stats.timeouts],
        [tr('新建中位'), stats.cold],
        [tr('复用中位'), stats.warm],
        [tr('复用波动'), stats.variation],
        [tr('复用峰值'), stats.warmPeak],
        [tr('最慢响应'), stats.peak],
      ].map(([label, value], i) => <div key={label}>
        <div className="text-muted-foreground">{label}</div>
        <div className={cn('mono mt-1 font-semibold', i === 0 && stats.rate !== '100%' && 'text-warning')}>{value}</div>
      </div>)}
    </div>
    <div className="mt-3 grid grid-cols-8 gap-1 text-center text-xs">
      {samples.map((s, i) => <span key={i} className={cn('mono rounded px-0.5 py-1',
        s.ms == null ? 'bg-danger-soft text-destructive' : s.reused === false ? 'bg-accent-soft text-primary' : 'bg-muted text-foreground')}
        title={s.status ? 'HTTP ' + s.status : undefined}>
        {s.ms ?? (s.timeout ? tr('超时') : s.status ? 'HTTP ' + s.status : tr('失败'))}
      </span>)}
    </div>
  </>
}

export function StabilityDialog({ nodes, kernelPath, onClose }: {
  nodes: NodeRecord[]
  kernelPath: string
  onClose: () => void
}) {
  const [results, setResults] = useState<Record<string, StabilitySample[] | string>>({})
  const [current, setCurrent] = useState('')
  const running = useRef(false)
  const cancelled = useRef(false)

  function stop() {
    if (!running.current || cancelled.current) return
    cancelled.current = true
    void air.cancelStability().catch(() => {})
  }
  useEffect(() => () => stop(), [])

  async function run() {
    if (running.current) return
    running.current = true
    cancelled.current = false
    setResults({})
    try {
      for (const node of nodes) {
        setCurrent(node.id)
        let result: StabilitySample[] | string
        try { result = await air.testStability(kernelPath, node.id) }
        catch (e) { result = e instanceof Error ? e.message : String(e) }
        if (cancelled.current) break
        setResults(prev => ({ ...prev, [node.id]: result }))
      }
    } finally {
      running.current = false
      setCurrent('')
    }
  }

  return <Dialog open onOpenChange={open => { if (!open) { stop(); onClose() } }}>
    <DialogContent showCloseButton className="max-w-[680px]">
      <DialogHeader><DialogTitle>{tr('稳定性对比')}</DialogTitle></DialogHeader>
      <DialogDescription className="pb-3 text-xs leading-5">
        <span className="mono">https://daily-cloudcode-pa.googleapis.com/</span><br />
        {tr('逐个节点独立请求 2 组，每组 4 次，单次限时 5 秒。仅 HTTP 200 或 404 计成功，不切换当前节点。')}
      </DialogDescription>
      <div className="flex min-h-0 flex-col gap-2 overflow-y-auto" aria-live="polite">
        {nodes.map(node => {
          const result = results[node.id]
          return <section key={node.id} className="rounded-lg border border-border p-3">
            <div className="flex items-center gap-3">
              <strong className="min-w-0 flex-1 truncate text-sm"><FlagText text={node.name} /></strong>
              <span className="max-w-[32%] truncate text-xs text-muted-foreground">{node.source}</span>
              {node.id === current && <span className="text-xs text-primary">{tr('正在测速…')}</span>}
            </div>
            {result && <div className="mt-3">{typeof result === 'string'
              ? <span className="text-xs text-destructive">{result}</span>
              : <Summary samples={result} />}</div>}
          </section>
        })}
      </div>
      <p className="pt-3 text-xs leading-5 text-muted-foreground">
        {tr('按顺序显示响应头耗时（ms），高亮新连接。波动为同一连接相邻成功请求的平均时差，失败不参与耗时统计。')}
        {tr('样本较少，仅反映 HTTPS 请求，不能代表实际语音质量。')}
      </p>
      <DialogFooter className="justify-end">
        <Button variant="outline" onClick={() => { stop(); onClose() }}>{tr('关闭')}</Button>
        {current ? <Button onClick={stop}>{tr('停止测试')}</Button>
          : <Button onClick={() => void run()}>{tr('开始对比')}</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>
}
