import { useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Check, Clock3, EllipsisVertical, Globe, Pencil, Plus, Trash2, Zap } from 'lucide-react'
import { air } from '@/platform/desktop/air'
import { tr } from '@/shared/i18n/messages'
import { cn, formatDateTime } from '@/shared/lib/utils'
import { Badge } from '@/shared/ui/badge'
import { Button } from '@/shared/ui/button'
import { Card, CardHeader, CardTitle } from '@/shared/ui/card'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/shared/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/shared/ui/dropdown-menu'
import { Input } from '@/shared/ui/input'
import { Label } from '@/shared/ui/label'
import { ProbeSpinner } from '@/shared/ui/NodeLatencyButton'
import { defaults, intervals, websiteUrl, type Website, type Sample, type WebsiteMonitor } from './useWebsiteMonitor'
import bingLogo from './service-logos/bing.png'
import chatgptLogo from './service-logos/chatgpt.svg'
import cloudflareLogo from './service-logos/cloudflare.png'
import githubLogo from './service-logos/github.svg'
import googleLogo from './service-logos/google.png'
import wikipediaLogo from './service-logos/wikipedia.png'
import youtubeLogo from './service-logos/youtube.png'

const logos = new Map([
  ['www.google.com', googleLogo], ['github.com', githubLogo], ['www.youtube.com', youtubeLogo],
  ['chatgpt.com', chatgptLogo], ['www.cloudflare.com', cloudflareLogo], ['en.wikipedia.org', wikipediaLogo],
  ['www.bing.com', bingLogo],
])

function latencyLabel(sample: Sample) {
  if (sample.ms != null) return sample.ms + ' ms'
  return sample.timedOut ? tr('超时') : sample.status && sample.status >= 400 ? 'HTTP ' + sample.status : tr('失败')
}

function details(sample: Sample) {
  return [
    formatDateTime(sample.at, { seconds: true }),
    sample.firstMs != null && tr('首次连接 {0} ms', sample.firstMs),
    sample.reusedMs.length > 0 && tr('复用耗时 {0} ms', sample.reusedMs.join(' / ')),
    sample.status && 'HTTP ' + sample.status,
    sample.failed && latencyLabel(sample),
  ].filter(Boolean).join('\n')
}

function LatencyBars({ history }: { history: Sample[] }) {
  return <div className="grid h-5 min-w-0 grid-cols-[repeat(16,minmax(0,1fr))] items-end gap-px @[25rem]:gap-0.5" aria-hidden="true">
    {Array.from({ length: 16 }, (_, i) => {
      const sample = history[i - 16 + history.length]
      const ms = sample?.ms
      return <span key={i} title={sample && details(sample)}
        className={cn('rounded-t-[2px] hover:brightness-125', !sample ? 'bg-muted-foreground/20' :
          ms == null || ms >= 1800 ? 'bg-destructive' : ms > 500 ? 'bg-warning' : 'bg-success/85')}
        style={{ height: !sample ? 2 : ms == null ? '100%' : Math.max(15, Math.min(100, Math.sqrt(ms / 1800) * 100)) + '%' }} />
    })}
  </div>
}

function TestButton({ label, busy, enabled, onTest }: { label: string; busy: boolean; enabled: boolean; onTest: () => void }) {
  return <Button variant="ghost" size="icon-sm" className="text-primary disabled:opacity-80"
    aria-label={label} title={enabled ? label : tr('启用规则或全局代理后测速')}
    disabled={!enabled || busy} aria-busy={busy} onClick={onTest}>
    {busy ? <ProbeSpinner compact={false} /> : <Zap className="size-4" />}
  </Button>
}

function WebsiteEditor({ initial, monitor, close }: {
  initial: Website | null
  monitor: WebsiteMonitor
  close: () => void
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [address, setAddress] = useState(initial?.url ?? '')
  const [error, setError] = useState('')
  return <Dialog open onOpenChange={open => { if (!open) close() }}>
    <DialogContent showCloseButton className="max-w-[390px]">
      <DialogHeader><DialogTitle>{initial ? tr('编辑网站') : tr('添加网站')}</DialogTitle></DialogHeader>
      <form onSubmit={event => {
        event.preventDefault()
        const text = address.trim()
        const url = websiteUrl(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : 'https://' + text)
        if (!url) return setError(tr('请填写不含账号密码的 HTTP 或 HTTPS 网站地址'))
        if (monitor.sites.some(s => s !== initial && s.url === url)) return setError(tr('该网址已添加'))
        const item = { name: name.trim() || new URL(url).hostname, url }
        monitor.changeSites(initial ? monitor.sites.map(s => s === initial ? item : s) : [item, ...monitor.sites])
        if (initial?.url !== url) monitor.test(url)
        close()
      }}>
        <Label htmlFor="website-name">{tr('网站名称')}</Label>
        <Input id="website-name" className="mt-1.5 mb-3" value={name} maxLength={48} placeholder="Microsoft"
          onChange={e => setName(e.target.value)} />
        <Label htmlFor="website-address">{tr('检测地址')}</Label>
        <Input id="website-address" className="mono mt-1.5" required spellCheck={false} maxLength={2048}
          placeholder="https://www.microsoft.com/" value={address} onChange={e => { setAddress(e.target.value); setError('') }} />
        {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
        <DialogFooter className="justify-end">
          <Button type="button" variant="ghost" onClick={close}>{tr('取消')}</Button>
          <Button type="submit" variant="default">{tr('保存')}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}

export function ServiceConnectivityCard({ monitor, onError }: {
  monitor: WebsiteMonitor
  onError: (error: unknown) => void
}) {
  const { sites, history, pending, enabled, test, changeSites, minutes, changeInterval } = monitor
  const [editor, setEditor] = useState<Website | null>()
  const list = useRef<HTMLDivElement>(null)

  function move(index: number, offset: number) {
    const next = [...sites]
    next.splice(index + offset, 0, ...next.splice(index, 1))
    changeSites(next)
    requestAnimationFrame(() => list.current?.children[index + offset]?.scrollIntoView({ block: 'nearest' }))
  }

  return <Card className="min-h-0 min-w-0 overflow-hidden px-2 pb-1.5">
    <CardHeader className="h-11 shrink-0 pl-1.5">
      <div className="flex items-center gap-2">
        <Globe className="size-4 text-primary" />
        <CardTitle>{tr('网站监测')}</CardTitle>
        <Badge className="mono" variant="accent">{sites.length}</Badge>
      </div>
      <div className="flex items-center gap-0.5">
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={tr('网站检测间隔')} title={tr('网站检测间隔')} />}>
            <Clock3 className={cn('size-4', minutes > 0 && 'text-primary')} />
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {intervals.map(n => <DropdownMenuItem key={n} onClick={() => changeInterval(n)}>
              <Check className={minutes === n ? 'text-primary' : 'invisible'} />
              {n ? tr('每 {0} 分钟', n) : tr('关闭定时检测')}
            </DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
        <TestButton label={tr('全部网站测速')} enabled={enabled && sites.length > 0}
          busy={pending.length > 0} onTest={() => test()} />
        <Button variant="ghost" size="icon-sm" aria-label={tr('添加网站')} title={tr('添加网站')} onClick={() => setEditor(null)}>
          <Plus className="size-4.5 text-primary" />
        </Button>
      </div>
    </CardHeader>
    <div ref={list} className="air-scroll @container min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1"
      role="region" aria-label={tr('网站监测')} tabIndex={0}>
      {sites.map((site, index) => {
        const address = new URL(site.url)
        const logo = logos.get(address.hostname)
        const link = defaults.some(d => d.url === site.url) ? address.origin : site.url
        const samples = history[site.url] ?? []
        const last = samples.at(-1)
        const busy = pending.includes(site.url)
        const testLabel = tr('检测 {0}', site.name)
        return <div key={site.url} className="grid h-1/5 max-h-14 min-h-[32px] grid-cols-[minmax(6.5rem,1fr)_minmax(0,1fr)_4.8rem_1.75rem_1.75rem] items-center rounded-md border-b border-border-subtle pl-1.5 last:border-b-0 hover:bg-muted/60">
          <button type="button" className="flex min-w-0 cursor-pointer items-center gap-2 pr-1 text-[13px] font-medium hover:text-primary"
            title={tr('用默认浏览器打开 {0}', site.name) + '\n' + site.url}
            onClick={() => void air.openServiceLink(link).catch(onError)}>
            {logo ? <img className={cn('size-4.5 shrink-0 object-contain', [githubLogo, wikipediaLogo].includes(logo) && 'dark:invert')}
              alt="" src={logo} /> : <Globe className="size-4 shrink-0 text-primary" />}
            <span className="truncate">{site.name}</span>
          </button>
          <LatencyBars history={samples} />
          <button type="button" className={cn('mono cursor-pointer truncate text-right text-xs font-semibold tabular-nums',
            busy || !last ? 'text-muted-foreground' : last.ms == null || last.ms >= 1800 ? 'text-destructive' : last.ms > 500 ? 'text-warning' : 'text-success')}
            disabled={!enabled || busy} title={last ? details(last) : testLabel} onClick={() => test(site.url)}>
            {last ? latencyLabel(last) : '—'}
          </button>
          <TestButton label={testLabel} enabled={enabled} busy={busy} onTest={() => test(site.url)} />
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" title={tr('管理 {0}', site.name)} aria-label={tr('管理 {0}', site.name)} />}>
              <EllipsisVertical />
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onClick={() => setEditor(site)}><Pencil />{tr('编辑网站')}</DropdownMenuItem>
              <DropdownMenuItem disabled={!index} onClick={() => move(index, -1)}><ArrowUp />{tr('上移')}</DropdownMenuItem>
              <DropdownMenuItem disabled={index === sites.length - 1} onClick={() => move(index, 1)}><ArrowDown />{tr('下移')}</DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onClick={() => changeSites(sites.filter(s => s !== site))}>
                <Trash2 />{tr('删除网站')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      })}
      {!sites.length && <Button className="size-full" variant="ghost" onClick={() => setEditor(null)}><Plus />{tr('添加网站')}</Button>}
    </div>
    {editor !== undefined && <WebsiteEditor initial={editor} monitor={monitor} close={() => {
      if (editor === null && list.current) list.current.scrollTop = 0
      setEditor(undefined)
    }} />}
  </Card>
}
