import { pinyin } from 'pinyin-pro'

const cache = new Map<string, string>()

/** 原文 + 全拼 + 首字母，缓存避免每次输入都重算整棵选项树 */
function haystack(text: string): string {
  const hit = cache.get(text)
  if (hit !== undefined) return hit
  let value = text.toLowerCase()
  // 只有含汉字时才走拼音转换，英文/数字下拉保持原样
  if (/[\u3400-\u9fff]/.test(text)) {
    try {
      const full = pinyin(text, { toneType: 'none', type: 'array' }).join(' ')
      const initials = pinyin(text, { pattern: 'first', toneType: 'none', type: 'array' }).join('')
      value = `${value} ${full.toLowerCase()} ${initials.toLowerCase()}`.replace(/\s+/g, ' ')
    } catch {
      // 转换异常时退回原文匹配，不阻断下拉
    }
  }
  if (cache.size > 5000) cache.clear()
  cache.set(text, value)
  return value
}

/** 下拉搜索统一匹配：原文 / 全拼 / 首字母，多个空格分词逐段命中 */
export function matchesSearch(text: unknown, query: string): boolean {
  const kw = query.trim().toLowerCase()
  if (!kw) return true
  const hay = haystack(String(text ?? ''))
  return kw.split(/\s+/).every((word) => hay.includes(word))
}
