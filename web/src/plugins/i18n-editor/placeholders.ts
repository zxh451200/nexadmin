// 与后端 plugins/i18n-editor/plugin.go 的 samePlaceholders 同一口径：
// printf 动词要求按顺序完全一致，命名占位符允许换位置但不能丢失、重复或新增。

const printfToken = /%%|%(?:\[[1-9][0-9]*\])?[-+# 0]*(?:[0-9]+|\*|\[[1-9][0-9]*\]\*)?(?:\.(?:[0-9]+|\*|\[[1-9][0-9]*\]\*))?(?:\[[1-9][0-9]*\])?[vTtbcdoOqxXUeEfFgGspw]/g
const namedToken = /\{\{[A-Za-z_0-9][A-Za-z0-9_.]*\}\}|\{[A-Za-z_0-9][A-Za-z0-9_.]*\}/g

function printfTokens(text: string): string[] {
  return (text.match(printfToken) ?? []).filter((t) => t !== '%%')
}

function namedTokens(text: string): string[] {
  return (text.match(namedToken) ?? []).sort()
}

export function samePlaceholders(source: string, value: string): boolean {
  const a = namedTokens(source)
  const b = namedTokens(value)
  if (a.length !== b.length || a.some((v, i) => v !== b[i])) return false
  const pa = printfTokens(source)
  const pb = printfTokens(value)
  return pa.length === pb.length && pa.every((v, i) => v === pb[i])
}
