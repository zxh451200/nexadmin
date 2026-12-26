import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { OptionList } from '@/framework/components/pickers/OptionList'
import { PickerShell } from '@/framework/components/pickers/PickerShell'
import { PickerTrigger } from '@/framework/components/pickers/PickerTrigger'
import { FormGrid, FormSection } from '@/framework/components/FormLayout'
import {
  LocaleFormActions,
  LocaleFormProvider,
  LocalizedField,
  LocaleFormHeader,
  SharedFieldShell,
  useLocaleForm,
  useSharedField,
  type TranslateBatch,
} from '@/framework/components/i18n'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { DateTimePicker } from '@/framework/components/DateTimePicker'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { SwitchRow } from '@/framework/components/SwitchField'
import { TagsInput } from '@/framework/components/TagsInput'
import { ImageUrlField } from '@/framework/components/ImageUrlField'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { EditorSchemaGate } from './EditorSchemaGate'
import { slugify } from './format'
import { translateContent, useCategories, useI18nSchema, useLanguages, useSaveCategory, useSavePost, usePostTagsMax, type PostCategory, type SitePost } from './api'

/** 栏目 slug 的口径与后端 slugReg 一致：小写字母、数字与连字符，长度 1-64。 */
const slugReg = /^[a-z0-9][a-z0-9-]{0,63}$/

/**
 * 分组外壳：与 SharedFieldShell 同款标签行，但外层是 div。
 * 栏目面板里第一颗复选框会被 label 认成「本标签的控件」，点标题就误勾一个栏目。
 */
function SharedGroup({ label, children }: { label: ReactNode; children: ReactNode }) {
  const { t } = useTranslation()
  const { isSource } = useLocaleForm()
  return (
    <div className="flex flex-col gap-1 text-sm">
      <span className={cn('inline-flex min-h-7 items-center gap-1.5', !isSource && 'text-muted-foreground')}>
        <span className="inline-flex items-baseline">{label}</span>
        {!isSource ? (
          <span className="rounded border px-1 text-[10px] font-semibold">{t('localeForm.sharedTag')}</span>
        ) : null}
      </span>
      {children}
    </div>
  )
}

/**
 * 表单主体：整份表单只有一套，切语言换的是数据源。
 * 可翻译字段交给 LocaleFormProvider，slug/封面/分类/标签/关键词这类共用字段留在本地 state。
 * 弹窗外壳也由本组件渲染：底部按钮要用这里的 submit 与 state，必须留在 Provider 内。
 */
function PostFormBody({
  onOpenChange, editing, onManageCategories,
}: {
  onOpenChange: (v: boolean) => void
  editing: SitePost | null
  onManageCategories: () => void
}) {
  const { t } = useTranslation()
  // 标签上限取自服务端 /limits（与 taxonomy.go 的 maxTagsPerPost 同源）：界面先挡住，别等保存才报错。
  const tagsMax = usePostTagsMax()
  const save = useSavePost()
  const saveCategory = useSaveCategory()
  const { data: categories = [], isLoading: categoriesLoading } = useCategories()
  const lf = useLocaleForm()
  const { disabled: sharedDisabled } = useSharedField()
  const [slug, setSlug] = useState(editing?.slug ?? '')
  const [coverUrl, setCoverUrl] = useState(editing?.coverUrl ?? '')
  const [publishedAt, setPublishedAt] = useState(editing?.publishedAt ?? '')
  const [seoKeywords, setSeoKeywords] = useState(editing?.seoKeywords ?? '')
  const [noindex, setNoindex] = useState(editing?.noindex ?? false)
  const [pinned, setPinned] = useState(editing?.pinned ?? false)
  const [author, setAuthor] = useState(editing?.author ?? '')
  const [catIds, setCatIds] = useState<string[]>(() => (editing?.categories ?? []).map((c) => c.id))
  const [tags, setTags] = useState<string[]>(() => (editing?.tags ?? []).map((x) => x.name))
  const [newCatTitle, setNewCatTitle] = useState('')
  const [newCatSlug, setNewCatSlug] = useState('')
  const [catFormOpen, setCatFormOpen] = useState(false)
  // 一个栏目都没有时新建入口直接摊开：否则用户面对空面板只剩「分类与标签…」一条路。
  const catFormShown = catFormOpen || (!categories.length && !categoriesLoading)
  const atTagLimit = tags.length >= tagsMax
  // 行内快建的焦点管理：展开即聚焦第一个字段（名称），收起后焦点回入口按钮——
  // 之前展开后焦点还留在按钮上，键盘用户要重新寻路。
  const catTitleRef = useRef<HTMLInputElement>(null)
  const catToggleRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (catFormShown) catTitleRef.current?.focus()
  }, [catFormShown])
  // slug 是所有语言共用的，但每门语言有各自的路径前缀；提示按当前编辑的语言拼。
  const pathPrefix = lf.locales.find((l) => l.code === lf.active)?.prefix
  const articlePath = `${pathPrefix ? `/${pathPrefix}` : ''}/news/${slug || '…'}`
  // 站内相对路径或绝对地址；别的一律拦住，否则存下去就是死链（公开页还有 og:image 跟着指向它）。
  const coverInvalid = coverUrl.trim() !== '' && !/^(https?:\/\/|\/)/i.test(coverUrl.trim())

  const addCategory = async () => {
    const title = newCatTitle.trim()
    if (!title) {
      toast.error(t('plugin_website.post.categoryRequired'))
      catTitleRef.current?.focus()
      return
    }
    // slug 留空 = 服务端按标题走 pkg/slug 行业标准生成；手填了才做本地格式校验
    const slugValue = newCatSlug.trim()
    if (slugValue && !slugReg.test(slugValue)) {
      toast.error(t('plugin_website.post.categorySlugInvalid'))
      return
    }
    try {
      const row = await saveCategory.mutateAsync({ data: { title, slug: slugValue, sort: 0, i18nJson: '' } })
      // 建完就挂上：栏目是共用字段，译文态下这条入口已经置灰，不会走到这里
      setCatIds((ids) => (ids.includes(row.id) ? ids : [...ids, row.id]))
      setNewCatTitle('')
      setNewCatSlug('')
      setCatFormOpen(false)
      catToggleRef.current?.focus() // 面板收起后焦点回入口，别丢到 body
    } catch {
      // 服务端原因由 http 拦截器统一弹出，这里再补一条「操作失败」就是同一件事说两遍
    }
  }

  const submit = async () => {
    const base = lf.baseValues()
    if (!(base.title ?? '').trim()) {
      toast.error(t('plugin_website.post.required'))
      return
    }
    if (coverInvalid) {
      toast.error(t('plugin_website.fields.coverInvalid'))
      return
    }
    try {
      await save.mutateAsync({
        id: editing?.id,
        data: {
          // slug 留空 = 服务端按标题走 pkg/slug 行业标准生成；前端预填同一算法只是省一次输入
          slug: slug.trim() || slugify(base.title ?? ''),
          coverUrl,
          published: lf.publishedOf(lf.defaultLocale),
          // 只有发布态才有发布时间；空串表示交给服务端按「首次发布写当前时间」处理，
          // 设为未来时间即定时发布：到点前公开端不展示。
          publishedAt: lf.publishedOf(lf.defaultLocale) && publishedAt ? publishedAt : undefined,
          seoKeywords,
          noindex,
          pinned,
          author,
          categoryIds: catIds,
          tags,
          ...lf.serialize(),
          // 行上的裸列永远存原文
          title: base.title ?? '',
          summary: base.summary ?? '',
          seoTitle: base.seoTitle ?? '',
          seoDesc: base.seoDesc ?? '',
          content: base.content ?? '',
        },
      })
      toast.success(t('common.operateSuccess'))
      onOpenChange(false)
    } catch {
      // 服务端原因由 http 拦截器统一弹出，这里再补一条「操作失败」就是同一件事说两遍
    }
  }

  return (
    <ResponsiveDialog
      open
      onOpenChange={onOpenChange}
      title={editing ? t('plugin_website.post.edit') : t('plugin_website.post.create')}
      size="lg"
      side="right"
      className="space-y-4"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
          <Button disabled={save.isPending} onClick={() => void submit()}>
            {save.isPending ? t('common.loading') : t('common.save')}
          </Button>
        </>
      }
    >
      <LocaleFormHeader hint={t('plugin_website.i18n.switchHint')} />
      <div className="flex flex-col gap-5">
        <FormSection title={t('plugin_website.post.section.basic')}>
          <LocalizedField fieldKey="title" required />
          <SharedFieldShell labelKey="plugin_website.fields.slug">
            <Input
              maxLength={64}
              value={slug}
              disabled={sharedDisabled}
              onChange={(e) => setSlug(e.target.value)}
              placeholder={t('plugin_website.fields.slugAuto')}
              className="font-mono"
            />
            <span className="text-xs text-muted-foreground">{articlePath}</span>
          </SharedFieldShell>
          <LocalizedField fieldKey="summary" />
        </FormSection>
        <FormSection title={t('plugin_website.post.section.content')}>
          <SharedFieldShell labelKey="plugin_website.fields.coverUrl">
            <ImageUrlField
              value={coverUrl}
              onChange={setCoverUrl}
              disabled={sharedDisabled}
              title={t('plugin_website.fields.coverUpload')}
              hint={t('plugin_website.fields.coverHint')}
              placeholder={t('plugin_website.fields.coverPlaceholder')}
              crop={{ width: 1200, height: 630 }}
              previewBelow
              aria-label={t('plugin_website.fields.coverUrl')}
            />
            {coverInvalid ? (
              <span className="text-xs text-destructive">{t('plugin_website.fields.coverInvalid')}</span>
            ) : null}
          </SharedFieldShell>
          <LocalizedField fieldKey="content" className="min-h-40" />
          <LocaleFormActions />
        </FormSection>
        <FormSection title={t('plugin_website.post.section.taxonomy')}>
          <SharedGroup label={t('plugin_website.post.categories')}>
            <div className="flex flex-col gap-1.5" role="group" aria-label={t('plugin_website.post.categories')}>
              {/* select 式触发器 + 可搜索多选弹层：分类多时搜索定位，行尾文章数保留 */}
              <PostCategoryPicker
                value={catIds}
                onChange={setCatIds}
                categories={categories}
                disabled={sharedDisabled}
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="link"
                  size="sm"
                  className="h-auto p-0"
                  ref={catToggleRef}
                  aria-expanded={catFormShown}
                  onClick={() => setCatFormOpen((v) => !v)}
                >
                  <Plus aria-hidden="true" />
                  {catFormShown ? t('plugin_website.post.categoryCollapse') : t('plugin_website.post.categoryAdd')}
                </Button>
                {/* 分类与标签是全局清单，译文态下也能进去维护——它不动这篇新闻的挂载 */}
                <Button variant="link" size="sm" className="ms-auto h-auto p-0" onClick={onManageCategories}>
                  {t('plugin_website.post.manageCategories')}
                </Button>
              </div>
              {catFormShown ? (
                <div className="flex flex-col gap-1 border-t border-border pt-2">
                  {/* 行内输入没有 label 可挂星号：组提示行承担「标题必填」的标注 */}
                  <p className="flex items-center gap-1 text-xs text-muted-foreground">
                    <RequiredMark /> {t('plugin_website.post.categoryTitleRequiredHint')}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      ref={catTitleRef}
                      value={newCatTitle}
                      onChange={(e) => setNewCatTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          void addCategory()
                        }
                      }}
                      placeholder={t('plugin_website.post.categoryTitle')}
                      aria-label={t('plugin_website.post.categoryTitle')}
                      className="w-40"
                      maxLength={100}
                      disabled={sharedDisabled}
                    />
                    <Input
                      value={newCatSlug}
                      onChange={(e) => setNewCatSlug(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          void addCategory()
                        }
                      }}
                      placeholder={t('plugin_website.post.categorySlugAuto')}
                      aria-label={t('plugin_website.post.categorySlug')}
                      className="w-40 font-mono"
                      maxLength={64}
                      disabled={sharedDisabled}
                    />
                    <Button size="sm" onClick={() => void addCategory()} disabled={sharedDisabled || saveCategory.isPending}>
                      <Plus aria-hidden="true" />
                      {t('plugin_website.post.categoryCreate')}
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          </SharedGroup>
          <SharedGroup label={t('plugin_website.post.tags')}>
            {/* 标签输入二合一（框架 TagsInput）：已建标签以芯片嵌在输入框内，回车/逗号收词，空值 Backspace 删最后一个。
                分隔符只收半角逗号（与原 commitTags 口径一致），回拼用「, 」。 */}
            <TagsInput
              value={tags.join(', ')}
              onChange={(v) =>
                setTags(
                  v
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean),
                )
              }
              max={tagsMax}
              list="post-tag-options"
              separators={/,/}
              joinWith=", "
              placeholder={t('plugin_website.post.tagInputPlaceholder')}
              ariaLabel={t('plugin_website.post.tags')}
              disabled={sharedDisabled}
            />
            {/* 已建标签作为候选：datalist 自动补全（TagsInput 的 list 透传），打字时直接选，不用背拼写 */}
            <datalist id="post-tag-options">
              {tags.map((tag) => (
                <option key={tag} value={tag} />
              ))}
            </datalist>
            {atTagLimit ? (
              <span className="text-xs text-muted-foreground">{t('plugin_website.post.tagLimit', { max: tagsMax })}</span>
            ) : null}
          </SharedGroup>
        </FormSection>
        <FormSection title={t('plugin_website.post.section.seo')}>
          <LocalizedField fieldKey="seoTitle" />
          <LocalizedField fieldKey="seoDesc" />
          <SharedFieldShell labelKey="plugin_website.fields.postSeoKeywords">
            <Input
              value={seoKeywords}
              maxLength={300}
              disabled={sharedDisabled}
              onChange={(e) => setSeoKeywords(e.target.value)}
              placeholder={t('plugin_website.fields.seoKeywords')}
            />
          </SharedFieldShell>
        </FormSection>
        <FormSection title={t('plugin_website.post.section.publish')}>
          {/* 开关归一组：三个都是「这篇要不要出现在公开站」，混在输入框之间只会打断阅读 */}
          <div className="divide-y divide-border rounded-lg border border-border">
            <SwitchRow
              bare
              className="px-3 py-2.5"
              label={t('plugin_website.fields.published')}
              checked={lf.publishedOf(lf.defaultLocale)}
              onCheckedChange={(on) => lf.setPublishedOf(lf.defaultLocale, on)}
            />
            <SwitchRow
              bare
              className="px-3 py-2.5"
              label={t('plugin_website.fields.noindex')}
              checked={noindex}
              onCheckedChange={setNoindex}
            />
            <SwitchRow
              bare
              className="px-3 py-2.5"
              label={t('plugin_website.fields.pinned')}
              checked={pinned}
              onCheckedChange={setPinned}
            />
          </div>
          <FormGrid cols={1}>
            <SharedFieldShell labelKey="plugin_website.fields.author">
              <Input
                value={author}
                maxLength={64}
                disabled={sharedDisabled}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder={t('plugin_website.fields.authorPlaceholder')}
              />
            </SharedFieldShell>
            {/* 发布时间：只在发布时生效；设为未来时间即定时发布 */}
            {lf.publishedOf(lf.defaultLocale) ? (
              <SharedFieldShell labelKey="plugin_website.fields.publishedAt">
                <DateTimePicker
                  value={publishedAt}
                  allowClear
                  onChange={(v) => setPublishedAt(v)}
                  placeholder={t('plugin_website.fields.publishedAtHint')}
                />
              </SharedFieldShell>
            ) : null}
          </FormGrid>
        </FormSection>
      </div>
    </ResponsiveDialog>
  )
}

/** 分类多选（select 式）：收起只占一行，展开是带搜索的多选清单，行尾保留文章数；勾选不关弹层。 */
function PostCategoryPicker({
  value, onChange, categories, disabled,
}: {
  value: string[]
  onChange: (ids: string[]) => void
  categories: PostCategory[]
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const kw = search.trim().toLowerCase()
  const shown = useMemo(
    () => (kw ? categories.filter((c) => c.title.toLowerCase().includes(kw)) : categories),
    [categories, kw],
  )
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id])
  // 触发器按清单顺序显示已选名称；没选时回占位文案
  const selectedTitles = categories.filter((c) => value.includes(c.id)).map((c) => c.title)
  return (
    <PickerShell
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (!o) setSearch('') // 关弹层清掉搜索词，下次打开回到全量清单
      }}
      disabled={disabled}
      title={t('plugin_website.post.categories')}
      trigger={
        <PickerTrigger
          disabled={disabled}
          placeholder={t('plugin_website.post.categoryFilter')}
          hasValue={value.length > 0}
          allowClear={false}
          display={selectedTitles.join(t('common.listSeparator'))}
        />
      }
    >
      <OptionList
        options={shown.map((c) => ({
          value: c.id,
          label: c.title,
          node: (
            <span className="flex w-full items-center gap-2">
              <span className="truncate">{c.title}</span>
              <span className="num ms-auto text-xs text-muted-foreground">{c.postCount}</span>
            </span>
          ),
        }))}
        value={value}
        multiple
        onSelect={toggle}
        search={search}
        onSearchChange={setSearch}
        emptyText={t(kw ? 'plugin_website.post.categoryNoMatch' : 'plugin_website.post.categoriesEmpty')}
      />
    </PickerShell>
  )
}

export function PostFormDialog({
  onOpenChange, editing, initialLocale, onManageCategories,
}: {
  onOpenChange: (v: boolean) => void
  editing: SitePost | null
  initialLocale?: string
  onManageCategories: () => void
}) {
  const { data: languages = [] } = useLanguages()
  const { data: schema, isError, refetch } = useI18nSchema('post')
  const defaultLocale = languages.find((l) => l.default)?.code ?? ''
  // 传输函数交给框架组件：它不认识插件路由，只负责按格式分批调用。
  const translate = useCallback<TranslateBatch>(
    (texts, to, format) => translateContent('post', texts, defaultLocale, to, format),
    [defaultLocale],
  )

  // schema 与语言清单是表单的前提，没到货前不给渲染——否则会闪出一个没有字段的空表单。
  if (!schema || !defaultLocale) {
    return <EditorSchemaGate onOpenChange={onOpenChange} error={isError} onRetry={() => void refetch()} />
  }

  return (
    <LocaleFormProvider
      schema={schema}
      locales={languages}
      defaultLocale={defaultLocale}
      base={{ title: editing?.title ?? '', summary: editing?.summary ?? '', seoTitle: editing?.seoTitle ?? '', seoDesc: editing?.seoDesc ?? '', content: editing?.content ?? '' }}
      i18nJson={editing?.i18nJson}
      publishedJson={editing?.publishedJson}
      sourcePublished={editing?.published ?? false}
      initialLocale={initialLocale}
      translate={translate}
    >
      <PostFormBody onOpenChange={onOpenChange} editing={editing} onManageCategories={onManageCategories} />
    </LocaleFormProvider>
  )
}
