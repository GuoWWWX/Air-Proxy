import { useDesktopBinding } from '@/features/settings/useDesktopBinding'
import { tr } from '@/shared/i18n/messages'
import {
  AppWindow,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  Check,
  Copy,
  Pause,
  Save,
  MousePointerClick,
  Play,
  Plus,
  Trash2,
  Waypoints,
  X,
  Zap,
} from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { cn, formatProtocol } from '@/shared/lib/utils'
import { Badge } from '@/shared/ui/badge'
import { Button } from '@/shared/ui/button'
import { FlagText } from '@/shared/ui/FlagText'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/shared/ui/context-menu'
import { Input } from '@/shared/ui/input'
import { Label } from '@/shared/ui/label'
import { showMessage } from '@/shared/ui/message'
import { Separator } from '@/shared/ui/separator'
import type { ChainProbeResult, ChainRecord, NodeRecord, ProxyStatus } from '@/platform/desktop/air'
import { latencyTone, NodeLatencyButton, ProbeSpinner } from '@/shared/ui/NodeLatencyButton'
import { AirSelect } from '../../shared/ui/AirSelect'

interface Props {
  nodes: NodeRecord[]
  chains: ChainRecord[]
  activeChainId: string
  chainName: string
  hops: string[]
  activeHopIndex: number | null
  proxy: ProxyStatus
  proxyPending?: 'start' | 'stop'
  switchingNode: boolean
  probe?: ChainProbeResult
  pending: boolean
  onVerify: () => void
  onMeasure: (id: string) => void
  isMeasuring: (id: string) => boolean
  onPauseChain: () => void
  onSelectChain: (id: string) => void
  onNewChain: () => void
  onSaveChain: () => Promise<string>
  onStartChain: () => void
  onDeleteChain: (id: string) => void
  onChangeName: (name: string) => void
  onChangeHops: (hops: string[]) => void
  onActiveHopChange: (index: number | null) => void
  onClose: () => void
  onBind: () => void
  onError: (error: unknown) => void
}

export function hopRoleLabel(index: number, total: number) {
  if (index === 0) return tr('前置')
  if (index === total - 1) return tr('出口')
  return tr('中转')
}

export function chainIsActive(proxy: ProxyStatus, id: string, hops: string[]) {
  const target = proxy.target
  return proxy.running && proxy.mode !== 'direct' && target?.kind === 'chain'
    && (!target.id || target.id === id)
    && target.hops.length === hops.length && hops.every((hop, i) => target.hops[i] === hop)
}

const iconButton = 'inline-flex size-7 shrink-0 cursor-pointer items-center justify-center text-primary transition-[color,scale] outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:scale-90 disabled:cursor-default disabled:opacity-40'

export function ChainInspector({
  nodes,
  chains,
  activeChainId,
  chainName,
  hops,
  activeHopIndex,
  proxy,
  proxyPending,
  switchingNode,
  probe,
  pending,
  onVerify,
  onMeasure,
  isMeasuring,
  onPauseChain,
  onSelectChain,
  onNewChain,
  onSaveChain,
  onStartChain,
  onDeleteChain,
  onChangeName,
  onChangeHops,
  onActiveHopChange,
  onClose,
  onBind,
  onError,
}: Props) {
  const binding = useDesktopBinding('chain', activeChainId)
  const [saving, setSaving] = useState(false)
  const [savedFeedback, setSavedFeedback] = useState(false)
  const savedTimer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(savedTimer.current), [])

  const nodeById = new Map(nodes.map(node => [node.id, node]))
  const readyHops = hops.filter(id => Boolean(id && nodeById.has(id)))
  const allFilled = hops.length >= 2 && readyHops.length === hops.length
  const active = chainIsActive(proxy, activeChainId, hops)
  const powerLabel = active ? tr('暂停此链路') : proxy.running ? tr('切换到此链路') : tr('启动此链路')
  const saveLabel = saving ? tr('保存中…') : savedFeedback ? tr('已保存') : tr('保存链路')
  const verified = probe && 'ip' in probe ? probe : undefined
  const delay = verified?.latencyMs
  const tone = delay == null ? undefined : latencyTone(delay)
  const delayText = delay != null ? delay + ' ms' : !probe ? '—' : verified?.timedOut ? tr('超时') : tr('失败')
  const delayTitle = [
    tr('整链延迟'), verified?.exitLookupMs != null && tr('出口查询耗时 {0} ms', verified.exitLookupMs),
    probe && 'error' in probe && probe.error,
  ].filter(Boolean).join('\n')
  const chainOptions = chains.map(chain => ({
    value: chain.id,
    label: tr("{0}（{1} 跳）", chain.name, chain.hops.length),
  }))

  function addHop() {
    const next = [...hops, '']
    onChangeHops(next)
    onActiveHopChange(next.length - 1)
  }

  function moveHop(index: number, delta: -1 | 1) {
    const target = index + delta
    if (target < 0 || target >= hops.length) return
    const next = [...hops]
    const current = next[index]!
    next[index] = next[target]!
    next[target] = current
    onChangeHops(next)
    if (activeHopIndex === index) onActiveHopChange(target)
    else if (activeHopIndex === target) onActiveHopChange(index)
  }

  function moveToExit(index: number) {
    const last = hops.length - 1
    if (index < 0 || index >= last) return
    const next = [...hops]
    const [item] = next.splice(index, 1)
    next.push(item!)
    onChangeHops(next)
    if (activeHopIndex === index) onActiveHopChange(last)
    else if (activeHopIndex !== null && activeHopIndex > index) {
      onActiveHopChange(activeHopIndex - 1)
    }
  }

  function removeOrClearHop(index: number) {
    if (hops.length > 2) {
      const next = hops.filter((_, i) => i !== index)
      onChangeHops(next)
      if (activeHopIndex === null) return
      if (activeHopIndex === index) {
        onActiveHopChange(Math.min(index, next.length - 1))
      } else if (activeHopIndex > index) {
        onActiveHopChange(activeHopIndex - 1)
      }
      return
    }
    const next = [...hops]
    next[index] = ''
    onChangeHops(next)
    onActiveHopChange(index)
  }

  async function copyExit(ip: string) {
    try {
      await navigator.clipboard.writeText(ip)
      showMessage({ type: 'success', title: tr('出口 IP 已复制') })
    } catch (error) { onError(error) }
  }

  async function save() {
    if (saving) return
    if (!allFilled) {
      onError(tr('链路至少需要 2 跳有效节点，请在左侧节点库选择后保存'))
      return
    }
    setSaving(true)
    setSavedFeedback(false)
    try {
      const savedId = await onSaveChain()
      await binding.save(savedId)
      setSavedFeedback(true)
      showMessage({ type: 'success', title: tr('链路已保存') })
      window.clearTimeout(savedTimer.current)
      savedTimer.current = window.setTimeout(() => setSavedFeedback(false), 1500)
    } catch (error) {
      onError(error)
    } finally {
      setSaving(false)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    void save()
  }

  return (
    <form
      onSubmit={submit}
      className="flex h-full min-h-0 flex-col rounded-[11px] border border-border bg-card shadow-(--shadow-drawer)"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold text-foreground">
          <button type="button" className="flex cursor-pointer items-center gap-2 hover:text-primary" onClick={onClose} title={tr('收起链路配置')}>
            <Waypoints className="size-4 text-primary" />{tr('链路配置')}
          </button>
        </h2>
        <div className="flex items-center gap-1.5">
          <button type="button" aria-label={powerLabel} aria-busy={Boolean(proxyPending)}
            title={proxy.mode === 'direct' ? tr('切换为规则或全局模式后可启动链路') : powerLabel}
            disabled={saving || switchingNode || Boolean(proxyPending) || (!active && (!allFilled || proxy.mode === 'direct'))}
            className={cn(iconButton, active && 'text-success')}
            onClick={active ? onPauseChain : onStartChain}>
            {proxyPending ? <ProbeSpinner compact={false} /> : active
              ? <Pause className="size-[18px] fill-current" />
              : <Play className="size-[18px] fill-current" />}
          </button>
          <button type="submit" className={cn(iconButton, savedFeedback && 'text-success')}
            aria-label={saveLabel} title={saveLabel} disabled={saving || !allFilled} aria-busy={saving}>
            {saving ? <ProbeSpinner compact={false} /> : savedFeedback ? <Check className="size-[18px]" /> : <Save className="size-[18px]" />}
          </button>
        </div>
      </div>

      <div className="air-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3">
        <div className="flex items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <AirSelect
              label={tr("已保存链路")}
              value={activeChainId}
              placeholder={chains.length ? tr('新建或选择已有链路') : tr('当前为新建链路')}
              options={chainOptions}
              onChange={onSelectChain}
            />
          </div>
          <Button type="button" variant="secondary" size="sm" onClick={onNewChain}>{tr("新建")}</Button>
          {activeChainId && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={tr("删除当前链路")}
              onClick={() => onDeleteChain(activeChainId)}
              className="text-destructive hover:bg-danger-soft hover:text-destructive"
            >
              <Trash2 />
            </Button>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          {binding.field}
          <Label htmlFor="chain-name-input">{tr("链路名称")}</Label>
          <Input
            id="chain-name-input"
            maxLength={80}
            placeholder={tr("选填，默认按首尾节点自动命名")}
            value={chainName}
            onChange={e => onChangeName(e.target.value)}
          />
        </div>

        <Separator />

        <ContextMenu>
          <ContextMenuTrigger render={<div className="flex flex-1 flex-col gap-2.5" />}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{tr('按顺序经过（{0} 跳）', hops.length)}</span>
              <div className="flex items-center gap-1.5">
                <span className={cn('mono text-base font-bold tabular-nums',
                  !probe ? 'text-muted-foreground' : tone === 'success' ? 'text-success' : tone === 'warning' ? 'text-warning' : 'text-destructive',
                  pending && 'opacity-50')}
                  title={delayTitle} role="status" aria-label={tr('整链延迟')}>{delayText}</span>
                <button type="button" className={iconButton} onClick={onVerify} disabled={pending || !allFilled}
                  aria-label={tr('测整链')} title={pending ? tr('探测中…') : tr('测整链')} aria-busy={pending}>
                  {pending ? <ProbeSpinner compact={false} /> : <Zap className="size-4" />}
                </button>
              </div>
            </div>

            <div className="relative flex flex-col gap-2.5 pl-5">
              <div
                className="absolute top-4 bottom-6 left-[7px] w-px bg-border"
                aria-hidden="true"
              />

              {hops.map((hopId, index) => {
                const node = hopId ? nodeById.get(hopId) : undefined
                const role = hopRoleLabel(index, hops.length)
                const isFirst = index === 0
                const isLast = index === hops.length - 1
                const isActive = activeHopIndex === index

                const hopCard = (
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => onActiveHopChange(index)}
                    onKeyDown={e => {
                      if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault()
                        onActiveHopChange(index)
                      }
                    }}
                    className={cn(
                      'relative flex cursor-pointer flex-col gap-2 rounded-[9px] border p-2.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
                      isActive
                        ? 'border-primary bg-accent-soft/50 ring-1 ring-primary/25'
                        : 'border-border bg-muted/55 hover:border-accent-border dark:bg-background/60',
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'absolute top-3.5 -left-[18px] size-2.5 rounded-full border-2 border-card',
                        isLast
                          ? 'bg-success shadow-[0_0_0_3px_var(--success-soft)]'
                          : isFirst
                            ? 'bg-primary shadow-[0_0_0_3px_var(--accent-soft)]'
                            : 'bg-sky-500 shadow-[0_0_0_3px_var(--accent-soft)]',
                      )}
                    />

                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="text-xs font-semibold text-foreground">{tr('第 {0} 跳 · {1}', index + 1, role)}
                        </span>
                        {isActive && (
                          <Badge variant="accent" className="h-5 px-1.5">{tr("选点中")}</Badge>
                        )}
                      </div>

                      <div
                        className="flex shrink-0 items-center gap-0.5"
                        onClick={e => e.stopPropagation()}
                      >
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={tr("上移第 {0} 跳", index + 1)}
                          disabled={index === 0}
                          onClick={() => moveHop(index, -1)}
                          className="size-6 text-muted-foreground hover:text-foreground"
                        >
                          <ArrowUp className="size-3" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={tr("下移第 {0} 跳", index + 1)}
                          disabled={index === hops.length - 1}
                          onClick={() => moveHop(index, 1)}
                          className="size-6 text-muted-foreground hover:text-foreground"
                        >
                          <ArrowDown className="size-3" />
                        </Button>
                        {(hops.length > 2 || node) && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={hops.length > 2 ? tr("删除第 {0} 跳", index + 1) : tr("清空第 {0} 跳", index + 1)}
                            onClick={() => removeOrClearHop(index)}
                            className="size-6 text-muted-foreground hover:bg-danger-soft hover:text-destructive"
                          >
                            <X className="size-3" />
                          </Button>
                        )}
                      </div>
                    </div>

                    {node ? (
                      <div className="flex flex-col gap-1 border-t border-border-subtle pt-2">
                        <div className="flex items-center justify-between gap-2">
                          <strong className="truncate text-xs font-semibold text-foreground">
                            <FlagText text={node.name} />
                          </strong>
                          <Badge variant="mono">{formatProtocol(node.protocol)}</Badge>
                        </div>
                        <div className="flex items-center justify-between text-xs text-muted-foreground">
                          <span className="truncate">
                            <FlagText text={node.source} />
                          </span>
                          <NodeLatencyButton compact node={node} testing={isMeasuring(node.id)} onMeasure={() => onMeasure(node.id)} />
                        </div>
                      </div>
                    ) : (
                      <div
                        className={cn(
                          'flex items-center justify-center rounded-[7px] border border-dashed px-2.5 py-2.5 text-xs',
                          isActive
                            ? 'border-primary/60 bg-card font-medium text-primary'
                            : 'border-border bg-card/65 text-muted-foreground',
                        )}
                      >
                        {hopId ? tr('原节点已不存在，请从左侧重选') : tr('请在左侧节点库点选节点填入')}
                      </div>
                    )}
                  </div>
                )

                return (
                  <ContextMenu key={index}>
                    <ContextMenuTrigger render={hopCard} />
                    <ContextMenuContent>
                      <ContextMenuItem onClick={() => onActiveHopChange(index)}>
                        <MousePointerClick />{tr("在左侧重选节点")}</ContextMenuItem>
                      <ContextMenuSeparator />
                      <ContextMenuItem disabled={isFirst} onClick={() => moveHop(index, -1)}>
                        <ArrowUp />{tr("上移一跳")}</ContextMenuItem>
                      <ContextMenuItem disabled={isLast} onClick={() => moveHop(index, 1)}>
                        <ArrowDown />{tr("下移一跳")}</ContextMenuItem>
                      <ContextMenuItem disabled={isLast} onClick={() => moveToExit(index)}>
                        <ArrowDownToLine />{tr("移至末尾设为出口")}</ContextMenuItem>
                      {(hops.length > 2 || node) && (
                        <>
                          <ContextMenuSeparator />
                          <ContextMenuItem
                            variant="destructive"
                            onClick={() => removeOrClearHop(index)}
                          >
                            <Trash2 />
                            {hops.length > 2 ? tr('删除此跳') : tr('清空当前跳')}
                          </ContextMenuItem>
                        </>
                      )}
                    </ContextMenuContent>
                  </ContextMenu>
                )
              })}
            </div>

            <Button type="button" variant="secondary" size="sm" onClick={addHop} className="w-full">
              <Plus data-icon="inline-start" />{tr("添加一跳")}</Button>

            {verified && (
              <div className="flex items-center justify-between gap-2 border-t border-border-subtle pt-2.5 text-xs">
                <span className="shrink-0 text-muted-foreground">{tr('出口 IP')}</span>
                {verified.ip ? (
                  <Button type="button" variant="ghost" size="sm" className="mono min-w-0 gap-2 px-1 text-foreground"
                    title={tr('复制出口 IP · {0}', verified.ip)} onClick={() => void copyExit(verified.ip!)}>
                    <span className="truncate">{verified.ip}</span><Copy className="text-muted-foreground" />
                  </Button>
                ) : <span className="text-warning">{tr('出口查询失败')}</span>}
              </div>
            )}
            <div className="flex items-center justify-between gap-2 border-t border-border-subtle pt-2.5">
              <span className="text-xs font-medium text-foreground">{tr('应用分流')}</span>
              <Button type="button" variant="secondary" size="sm" onClick={onBind}>
                <AppWindow data-icon="inline-start" />{tr("绑定应用")}</Button>
            </div>
          </ContextMenuTrigger>

          <ContextMenuContent>
            <ContextMenuItem onClick={addHop}>
              <Plus />{tr("添加一跳")}</ContextMenuItem>
            <ContextMenuItem onClick={onNewChain}>
              <Waypoints />{tr("新建空白链路")}</ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem disabled={saving || !allFilled} onClick={() => void save()}>
              <Check />{tr("保存当前链路")}</ContextMenuItem>
            <ContextMenuItem disabled={pending || !allFilled} onClick={onVerify}>
              <Zap />
              {pending ? tr('探测中…') : tr('测整链')}
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      </div>

    </form>
  )
}
