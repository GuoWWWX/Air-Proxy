import { ChevronRight, CloudDownload, RefreshCw } from 'lucide-react'
import type { SubscriptionSource } from '@/platform/desktop/air'
import { tr } from '@/shared/i18n/messages'
import { cn, formatBytes, formatDateTime } from '@/shared/lib/utils'
import { useSubscriptionOrder } from '@/shared/proxy/useSubscriptionOrder'
import { Badge } from '@/shared/ui/badge'
import { Button } from '@/shared/ui/button'
import { Card, CardHeader, CardTitle } from '@/shared/ui/card'
import { FlagText } from '@/shared/ui/FlagText'
import type { Nodes } from '../nodes/useNodes'

export function subscriptionQuotaState(
  source?: {
    details?: {
      usage?: { upload: number; download: number; total: number; expire: number | null } | null
    } | null
  },
) {
  const usage = source?.details?.usage
  if (!usage) return undefined
  const used = usage.upload + usage.download
  const hasTotal = usage.total > 0
  const remaining = hasTotal ? Math.max(0, usage.total - used) : 0
  const expiresAt = usage.expire && usage.expire > 0 ? new Date(usage.expire * 1000) : undefined
  const validExpiry = expiresAt && Number.isFinite(expiresAt.getTime()) ? expiresAt : undefined
  const expired = Boolean(validExpiry && validExpiry.getTime() <= Date.now())
  const exhausted = hasTotal && used >= usage.total
  const low =
    (hasTotal && !exhausted && remaining / usage.total <= 0.2) ||
    Boolean(validExpiry && !expired && validExpiry.getTime() - Date.now() <= 3 * 86_400_000)
  const expiryLabel = validExpiry ? tr('{0} 到期', formatDateTime(validExpiry)) : undefined
  if (!hasTotal && !validExpiry && used <= 0) return undefined
  return {
    used,
    total: usage.total,
    remaining,
    hasTotal,
    expired,
    exhausted,
    low,
    expiryLabel,
  }
}

function updateLabel(timestamp?: number) {
  if (!timestamp) return '—'
  const date = new Date(timestamp)
  const now = new Date()
  const time = formatDateTime(date)
  if (date.toDateString() === now.toDateString()) return tr('今天 {0} 更新', time.slice(-5))
  now.setDate(now.getDate() - 1)
  if (date.toDateString() === now.toDateString()) return tr('昨天 {0} 更新', time.slice(-5))
  return tr('{0} 更新', time.slice(5))
}

export function SubscriptionCard({ store, sources, current, onOpen, onError }: {
  store: Nodes
  sources: SubscriptionSource[]
  current?: string
  onOpen: () => void
  onError: (error: unknown) => void
}) {
  const { sorted } = useSubscriptionOrder(sources)
  const rows = [...sorted].sort((a, b) => Number(b.id === current) - Number(a.id === current))
  const remote = rows.filter(s => s.details && s.details.kind !== 'file')
  const syncing = store.refreshing.length > 0
  const refreshLabel = syncing ? tr('正在同步订阅') : tr('刷新全部订阅')
  return (
    <Card className="min-h-0 min-w-0 overflow-hidden px-2 pb-1.5">
      <CardHeader className="h-10 shrink-0 border-b border-border-subtle pl-1.5">
        <div className="flex items-center gap-2">
          <CloudDownload className="size-4 text-primary" />
          <CardTitle>{tr('订阅信息')}</CardTitle>
          <Badge className="mono" variant="accent">{rows.length}</Badge>
        </div>
        <div className="flex gap-0.5">
          <Button variant="ghost" size="icon-sm" title={refreshLabel} aria-label={refreshLabel}
            disabled={syncing || !remote.length} aria-busy={syncing}
            onClick={() => store.syncSubscriptions(remote, onError)}>
            <RefreshCw className={cn('size-4 text-primary', syncing && 'animate-spin')} />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={onOpen} title={tr('前往订阅管理')} aria-label={tr('前往订阅管理')}>
            <ChevronRight className="size-4 text-primary" />
          </Button>
        </div>
      </CardHeader>
      <div className="air-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1" role="region" aria-label={tr('订阅信息')} tabIndex={0}>
        {rows.map(source => {
          const quota = subscriptionQuotaState(source)
          const ratio = quota?.hasTotal ? Math.round(quota.used / quota.total * 1000) / 10 : null
          const error = source.details?.refreshError
          const status = quota?.expired ? tr('已过期') : quota?.exhausted ? tr('流量用尽') : undefined
          const hint = [source.name, quota?.hasTotal && tr('剩余 {0}', formatBytes(quota.remaining)), quota?.expiryLabel,
            source.details?.updatedAt && formatDateTime(source.details.updatedAt), error].filter(Boolean).join(' · ')
          return (
            <button key={source.id} type="button" title={hint} onClick={onOpen}
              className="flex h-1/3 max-h-20 min-h-[46px] w-full cursor-pointer flex-col justify-center gap-1 border-b border-border-subtle px-1.5 text-left text-xs last:border-b-0 hover:bg-muted/60">
              <span className="flex w-full items-center gap-2">
                {current === source.id && <span className="size-1.5 shrink-0 rounded-full bg-success" aria-label={tr('当前节点')} />}
                <strong className="min-w-0 flex-1 truncate text-[13px]"><FlagText text={source.name} /></strong>
                <span className={cn('shrink-0 text-[11px] text-muted-foreground', (status || error) && 'text-destructive')}>
                  {store.refreshing.includes(source.id) ? tr('正在同步订阅') : status || (error ? tr('同步失败') : updateLabel(source.details?.updatedAt))}
                </span>
              </span>
              {quota?.hasTotal && ratio !== null ? (
                <span className="flex w-full items-center gap-2 tabular-nums">
                  <span className="shrink-0">{formatBytes(quota.used)} / {formatBytes(quota.total)}</span>
                  <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted-foreground/25">
                    <span className={cn('block h-full rounded-full', status ? 'bg-destructive' : quota.low ? 'bg-warning' : 'bg-primary')}
                      style={{ width: String(Math.min(ratio, 100)) + '%' }} />
                  </span>
                  <span className="min-w-10 text-right">{ratio}%</span>
                </span>
              ) : (
                <span className="truncate text-muted-foreground">{quota?.used ? tr('已用 {0}', formatBytes(quota.used)) : quota?.expiryLabel ?? tr('暂无流量信息')}</span>
              )}
            </button>
          )
        })}
        {!rows.length && <Button className="size-full" variant="ghost" onClick={onOpen}>{tr('导入订阅查看节点')}</Button>}
      </div>
    </Card>
  )
}
