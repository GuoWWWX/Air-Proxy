import { isSeq, parseDocument } from 'yaml'
import { tr } from '@/shared/i18n/messages'

export const subscriptionNodeMarker = 'x-air-custom-node'

export function appendSubscriptionNode(yaml: string, node: Record<string, unknown>) {
  const document = parseDocument(yaml)
  if (document.errors.length) throw new Error(document.errors[0].message)
  const entries = isSeq(document.contents) ? document.contents : document.get('proxies', true)
  if (!isSeq(entries)) throw new Error(tr('未找到 Clash YAML 节点'))
  const profile = document.toJS({ maxAliasCount: 50 })
  const nodes = Array.isArray(profile) ? profile : profile.proxies
  const groups = !Array.isArray(profile) && Array.isArray(profile['proxy-groups']) ? profile['proxy-groups'] : []
  if ([...nodes, ...groups].some(item => item?.name === node.name)) {
    throw new Error(tr('此名称已被同一订阅中的节点或分组使用'))
  }
  entries.add(document.createNode({ ...node, [subscriptionNodeMarker]: true }))
  return document.toString()
}
