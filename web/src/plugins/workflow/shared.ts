import { useEffect, useMemo, useState } from 'react'
import { resolveUserLabel } from '@/framework/modules/user/api'

// WorkflowPage 是工作流中心：待办 / 已办 / 我发起的 / 全部实例 / 流程定义。
// 流程定义用 bpmn-js 标准建模器编辑；实例详情展示只读流程图与当前待办。

export type Filter = 'todo' | 'done' | 'mine' | 'all'

// ---- 用户展示名（审批人/提交人不上屏原始 ID） ----

export function useUserNames(ids: string[]) {
  const [names, setNames] = useState<Record<string, string>>({})
  const key = useMemo(() => [...new Set(ids.filter(Boolean))].sort().join(','), [ids])

  useEffect(() => {
    if (!key) return
    const ac = new AbortController()
    let alive = true
    void Promise.all(
      key.split(',').map(async (id) => [id, await resolveUserLabel(id, ac.signal)] as const),
    ).then((entries) => {
      if (!alive) return
      const next: Record<string, string> = {}
      for (const [id, name] of entries) if (name) next[id] = name
      setNames((prev) => ({ ...prev, ...next }))
    })
    return () => {
      alive = false
      ac.abort()
    }
  }, [key])

  // 解析不到时返回空串：上屏绝不回退到原始用户 ID。
  return (id: string) => (id ? names[id] || '' : '')
}
