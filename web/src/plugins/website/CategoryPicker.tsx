import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { OptionList, type Option } from '@/framework/components/pickers/OptionList'
import { PickerShell } from '@/framework/components/pickers/PickerShell'
import { PickerTrigger } from '@/framework/components/pickers/PickerTrigger'
import { type CatNode } from './shared'

/** 枚举字段下拉（可搜）：币种/装运港口/付款方式不再手写。
 * 实现已提为框架共享组件（framework/components/ConstantPicker），站点设置的枚举字段同用一份。 */

/**
 * 产品类目多选（可搜）：与付款方式同款的弹出选择器，收起时只占一行，
 * 展开才见树形清单（缩进表层级、右侧商品数）；搜索命中时连同祖先链一起保留，层级不丢。
 * 层级不设限，任意层级都可勾（WooCommerce/Magento 同款口径）——类目树是运营自建的，
 * 公开页按整棵子树聚合，挂父级与挂末级在归档页看到的结果一致，无需限制。
 */
export function CategoryPicker({
  value, onChange, categories, disabled, className, showChildHint,
}: {
  value: string[]
  onChange: (ids: string[]) => void
  categories: CatNode[]
  disabled?: boolean
  className?: string
  /** 标出「这类目还有子类」：只在发布/编辑表单里开。筛选栏选父类是有意收窄范围，不需要这层解释。 */
  showChildHint?: boolean
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const byId = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories])
  const kw = search.trim().toLowerCase()
  const shown = useMemo(() => {
    if (!kw) return categories
    const keep = new Set<string>()
    for (const c of categories) {
      if (c.title.toLowerCase().includes(kw)) {
        keep.add(c.id)
        for (
          let p = c.parentId && c.parentId !== '0' ? byId.get(c.parentId) : undefined;
          p;
          p = p.parentId && p.parentId !== '0' ? byId.get(p.parentId) : undefined
        ) {
          keep.add(p.id)
        }
      }
    }
    return categories.filter((c) => keep.has(c.id))
  }, [categories, byId, kw])
  const options: Option[] = shown.map((c) => {
    // 有子类的行标一句「含子类」：商品允许挂在父类目上（类目是分组，不强制叶子），
    // 但父类目的计数是子树口径（含后代），不标出来容易被当成「这一类只有这么点货」。
    const hasKids = !!c.children?.length
    // 可见角标只给表单用；hover 说明在筛选栏也要保留（选父类做筛选时，知道它含多少货有用）
    const showHint = showChildHint && hasKids
    return {
      value: c.id,
      label: c.title,
      node: (
        <span className="flex w-full items-center gap-2">
          {/* 层级用「缩进 + 破折号前缀」表达——企业站后台（WordPress / 织梦一类）最通用的做法，
              比纯缩进更醒目：2 级「— 名称」，3 级「—— 名称」。 */}
          <span
            className="flex min-w-0 items-center"
            style={{ paddingInlineStart: `${(c.depth - 1) * 18}px` }}
          >
            {c.depth > 1 ? (
              <span aria-hidden="true" className="shrink-0 select-none pe-1.5 text-xs text-muted-foreground/60">
                {'—'.repeat(c.depth - 1)}
              </span>
            ) : null}
            <span className="truncate" title={c.title}>{c.title}</span>
          </span>
          {showHint ? (
            <span className="shrink-0 text-[11px] text-muted-foreground/80">
              {t('plugin_website.product.categoryHasChildren')}
            </span>
          ) : null}
          {/* 计数是子树口径（含后代），和筛选结果条数一致；有子类目的行补一句说明，免得被当成「直挂数」 */}
          <span
            className="num ms-auto text-xs text-muted-foreground"
            title={hasKids ? t('plugin_website.product.categoryCountIncl', { count: c.productCount }) : undefined}
          >
            {c.productCount}
          </span>
        </span>
      ),
    }
  })
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id])
  // 触发器按树形顺序显示已选名称，与清单里的视觉一致；带子类的补后缀，
  // 让「我挂在大类上」这件事在保存前就看得见，而不是保存后到前台才发现混排。
  const selectedTitles = categories
    .filter((c) => value.includes(c.id))
    .map((c) => (showChildHint && c.children?.length
      ? t('plugin_website.product.categoryWithChildren', { name: c.title })
      : c.title))
  return (
    <PickerShell
      open={open}
      onOpenChange={setOpen}
      disabled={disabled}
      title={t('plugin_website.product.categories')}
      // 表单里这类目字段常只占 1/3 列宽，弹层若等宽，缩进后的二级名字会被截。
      // 抬一个最小宽度，层级 + 名称 + 计数才有地方排开。
      contentClassName="min-w-72"
      trigger={
        <PickerTrigger
          className={className}
          disabled={disabled}
          placeholder={t('plugin_website.product.categoriesPlaceholder')}
          hasValue={value.length > 0}
          allowClear={false}
          display={selectedTitles.join(t('common.listSeparator'))}
        />
      }
    >
      <OptionList
        options={options}
        value={value}
        multiple
        onSelect={toggle}
        search={search}
        onSearchChange={setSearch}
        emptyText={t(kw ? 'plugin_website.product.categoryNoMatch' : 'plugin_website.product.categoriesEmpty')}
      />
    </PickerShell>
  )
}
