import { createContext, useContext, useEffect, useId } from 'react'

interface StepBlockRegistry {
  report: (sourceId: string, blocked: boolean, hint?: string) => void
}

// 默认空实现：子组件脱离向导单独渲染（如 mock / 预览）时不报错。
const StepBlockContext = createContext<StepBlockRegistry>({ report: () => {} })

export const StepBlockProvider = StepBlockContext.Provider

// useStepBlock 把子组件内部的错误/未通过状态（如连接测试未通过或未测试）上报给向导父组件，
// 用于禁用「下一步」并展示具体原因提示。卸载时自动清除本实例的标记，不影响后续步骤。
export function useStepBlock(blocked: boolean, hint?: string) {
  const { report } = useContext(StepBlockContext)
  const id = useId()
  useEffect(() => {
    report(id, blocked, hint)
    return () => report(id, false)
  }, [id, blocked, hint, report])
}
