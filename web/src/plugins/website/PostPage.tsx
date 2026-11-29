import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Copy, Download, ExternalLink, Eye, Globe, History, Pencil, Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { Can } from '@/framework/auth/Can'
import { usePermission } from '@/framework/auth/usePermission'
import { useAsyncJob } from '@/framework/hooks/use-async-job'
import { EmptyState } from '@/framework/components/EmptyState'
import { OptionPicker } from '@/framework/components/OptionPicker'
import { OptionList } from '@/framework/components/pickers/OptionList'
import { PickerShell } from '@/framework/components/pickers/PickerShell'
import { PickerTrigger } from '@/framework/components/pickers/PickerTrigger'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { DataTable, type Column } from '@/framework/components/DataTable'
import { hasActiveFilterValues } from '@/framework/components/table/use-client-filter'
import { useHeaderSort } from '@/framework/hooks/use-header-sort'
import { FilterBar } from '@/framework/components/FilterBar'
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
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { RowActions } from '@/framework/components/RowActions'
import { DateTimePicker } from '@/framework/components/DateTimePicker'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { SwitchRow } from '@/framework/components/SwitchField'
import { TagsInput } from '@/framework/components/TagsInput'
import { ImageUrlField } from '@/framework/components/ImageUrlField'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { EditorSchemaGate } from './EditorSchemaGate'
import TranslationStatus from './TranslationStatus'
import { formatTime, slugify } from './format'
import {
  MAX_POST_VERSIONS,
  createPostExportJob,
  fetchPostPreview,
  fetchPostVersion,
  translateContent,
  useCategories,
  useCopyPost,
  useDeleteCategory,
  useDeletePost,
  useDeletePosts,
  useDeleteTag,
  useI18nSchema,
  useLanguages,
  usePosts,
  usePostVersions,
  useRollbackPost,
  useSaveCategory,
  useSavePost,
  usePostTagsMax,
  useSaveTag,
  useSetPostStatus,
  useTags,
  toContentQuery,
  type ContentDraft,
  type ContentQuery,
  type PostCategory,
  type PostTag,
  type PostVersionDetail,
  type SitePost,
} from './api'

/** 栏目 slug 的口径与后端 slugReg 一致：小写字母、数字与连字符，长度 1-64。 */
const slugReg = /^[a-z0-9][a-z0-9-]{0,63}$/

/** 定时发布：整篇已置发布、但发布时间还在未来——到点前官网不展示，列表里要标出来。 */
function isScheduled(r: SitePost): boolean {
  return r.published && !!r.publishedAt && new Date(r.publishedAt).getTime() > Date.now()
}

function statusBadge(r: SitePost, t: (k: string) => string) {
  if (isScheduled(r)) return <Badge variant="info">{t('plugin_website.post.scheduled')}</Badge>
  return r.published
    ? <Badge variant="success">{t('plugin_website.publishedOn')}</Badge>
    : <Badge variant="outline">{t('plugin_website.publishedOff')}</Badge>
}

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

function PostFormDialog({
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

/** 栏目名编辑：原文与各语言展示名共用同一字段；slug 与新闻归属不变。 */
function CategoryI18nBody({ row, onOpenChange }: { row: PostCategory; onOpenChange: (v: boolean) => void }) {
  const { t } = useTranslation()
  const save = useSaveCategory()
  const lf = useLocaleForm()

  const submit = async () => {
    const title = lf.baseValues().title.trim()
    if (!title) {
      toast.error(t('plugin_website.post.categoryRequired'))
      return
    }
    try {
      await save.mutateAsync({
        id: row.id,
        data: { title, slug: row.slug, sort: row.sort, i18nJson: lf.serialize().i18nJson },
      })
      toast.success(t('common.operateSuccess'))
      onOpenChange(false)
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  return (
    <ResponsiveDialog side="right"
      open
      onOpenChange={onOpenChange}
      title={t('plugin_website.post.categoryI18nTitle', { name: row.title })}
      description={t('plugin_website.post.categoryI18nHint')}
      size="md"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
          <Button disabled={save.isPending} onClick={() => void submit()}>{t('common.save')}</Button>
        </>
      }
    >
      <LocaleFormHeader hint={t('plugin_website.i18n.switchHint')} />
      <div className="flex flex-col gap-3">
        <LocalizedField fieldKey="title" required />
        <LocaleFormActions />
      </div>
    </ResponsiveDialog>
  )
}

function CategoryI18nDialog({ row, onOpenChange }: { row: PostCategory; onOpenChange: (v: boolean) => void }) {
  const { data: languages = [] } = useLanguages()
  const { data: schema, isError, refetch } = useI18nSchema('category')
  const defaultLocale = languages.find((l) => l.default)?.code ?? ''
  const translate = useCallback<TranslateBatch>(
    (texts, to, format) => translateContent('category', texts, defaultLocale, to, format),
    [defaultLocale],
  )

  if (!schema || !defaultLocale) {
    return <EditorSchemaGate onOpenChange={onOpenChange} error={isError} onRetry={() => void refetch()} />
  }

  return (
    <LocaleFormProvider
      schema={schema}
      locales={languages}
      defaultLocale={defaultLocale}
      base={{ title: row.title }}
      i18nJson={row.i18nJson}
      translate={translate}
    >
      <CategoryI18nBody row={row} onOpenChange={onOpenChange} />
    </LocaleFormProvider>
  )
}

/** 分类与标签管理：紧凑的内联编辑弹窗，不值得单独开一个菜单页。 */
function TaxonomyManager({ onOpenChange }: { onOpenChange: (v: boolean) => void }) {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const { data: categories = [] } = useCategories()
  const { data: tags = [] } = useTags()
  const saveCategory = useSaveCategory()
  const removeCategory = useDeleteCategory()
  const saveTag = useSaveTag()
  const removeTag = useDeleteTag()
  const [newTitle, setNewTitle] = useState('')
  const [newSlug, setNewSlug] = useState('')
  const [i18nOf, setI18nOf] = useState<PostCategory | null>(null)

  const create = async () => {
    if (!newTitle.trim()) {
      toast.error(t('plugin_website.post.categoryRequired'))
      return
    }
    try {
      await saveCategory.mutateAsync({ data: { title: newTitle.trim(), slug: newSlug.trim(), sort: 0, i18nJson: '' } })
      setNewTitle('')
      setNewSlug('')
      toast.success(t('common.operateSuccess'))
    } catch {
      // 服务端原因由 http 拦截器统一弹出，这里再补一条「操作失败」就是同一件事说两遍
    }
  }

  const update = async (row: PostCategory, title: string, slug: string) => {
    if (!title.trim()) {
      toast.error(t('plugin_website.post.categoryRequired'))
      return
    }
    if (title === row.title && slug === row.slug) return
    try {
      // 行内只改原文与 slug：译文必须原样回传，否则保存一次名称就把别的语言清空了。
      await saveCategory.mutateAsync({ id: row.id, data: { title: title.trim(), slug: slug.trim(), sort: row.sort, i18nJson: row.i18nJson } })
      toast.success(t('common.operateSuccess'))
    } catch {
      // 服务端原因由 http 拦截器统一弹出，这里再补一条「操作失败」就是同一件事说两遍
    }
  }

  const onDeleteCategory = async (row: PostCategory) => {
    if (
      await confirm({
        destructive: true,
        description: t('plugin_website.post.categoryDeleteConfirm', { name: row.title, count: row.postCount }),
      })
    ) {
      try {
        await removeCategory.mutateAsync(row.id)
        toast.success(t('common.operateSuccess'))
      } catch {
        // 同上：拦截器已经把服务端原因说过了
      }
    }
  }

  const renameTag = async (row: PostTag, name: string) => {
    const trimmed = name.trim()
    if (!trimmed) {
      toast.error(t('plugin_website.post.tagRequired'))
      return
    }
    if (trimmed === row.name) return
    try {
      // 改名要回传原 slug：后端只在 slug 空着时按名字重新派生，换 slug 等于把分享出去的链接打断
      await saveTag.mutateAsync({ id: row.id, data: { name: trimmed, slug: row.slug } })
      toast.success(t('common.operateSuccess'))
    } catch {
      // 同上：拦截器已经把服务端原因说过了
    }
  }

  const onDeleteTag = async (row: PostTag) => {
    if (
      await confirm({
        destructive: true,
        description: t('plugin_website.post.tagDeleteConfirm', { name: row.name, count: row.postCount }),
      })
    ) {
      try {
        await removeTag.mutateAsync(row.id)
        toast.success(t('common.operateSuccess'))
      } catch {
        // 同上：拦截器已经把服务端原因说过了
      }
    }
  }

  return (
    <>
    <ResponsiveDialog side="right"
      open
      onOpenChange={onOpenChange}
      title={t('plugin_website.post.taxonomyTitle')}
      size="md"
      footer={<Button variant="outline" onClick={() => onOpenChange(false)}>{t('common.close')}</Button>}
    >
      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">{t('plugin_website.post.categories')}</p>
        {categories.map((c) => (
          <CategoryRow
            key={c.id}
            row={c}
            onSave={update}
            onI18n={() => setI18nOf(c)}
            onDelete={() => void onDeleteCategory(c)}
          />
        ))}
        {!categories.length ? <p className="text-sm text-muted-foreground">{t('plugin_website.post.categoriesEmpty')}</p> : null}
        <div className="mt-2 flex flex-col gap-1 border-t border-border pt-3">
          {/* 行内输入没有 label 可挂星号：组提示行承担「标题必填」的标注 */}
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <RequiredMark /> {t('plugin_website.post.categoryTitleRequiredHint')}
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder={t('plugin_website.post.categoryTitle')}
              aria-label={t('plugin_website.post.categoryTitle')}
              className="w-full sm:w-40"
              maxLength={100}
            />
            <Input
              value={newSlug}
              onChange={(e) => setNewSlug(e.target.value)}
              placeholder={t('plugin_website.post.categorySlug')}
              aria-label={t('plugin_website.post.categorySlug')}
              className="w-full font-mono sm:w-40"
              maxLength={64}
            />
            <Button size="sm" className="h-11 w-full sm:h-8 sm:w-auto" onClick={() => void create()} disabled={!newTitle.trim()}>
              <Plus aria-hidden="true" />
              {t('plugin_website.post.categoryCreate')}
            </Button>
          </div>
        </div>
        <div className="mt-2 flex flex-col gap-2 border-t border-border pt-3">
          <p className="text-sm font-medium">{t('plugin_website.post.tags')}</p>
          {tags.map((x) => (
            <TagRow key={x.id} row={x} onSave={renameTag} onDelete={() => void onDeleteTag(x)} />
          ))}
          {/* 标签不需要在这里新建：新闻编辑器里打字即建，这一节只负责改名与清理 */}
          {!tags.length ? <p className="text-sm text-muted-foreground">{t('plugin_website.post.tagsEmpty')}</p> : null}
        </div>
      </div>
    </ResponsiveDialog>
    {i18nOf ? (
      <CategoryI18nDialog
        row={i18nOf}
        onOpenChange={(v) => {
          if (!v) setI18nOf(null)
        }}
      />
    ) : null}
    </>
  )
}

/** 一行分类：标题/slug 就地编辑，失焦或点保存提交；slug 改动要走保存按钮（slug 是路由标识，不能失焦误存）。 */
function CategoryRow({
  row, onSave, onI18n, onDelete,
}: {
  row: PostCategory
  onSave: (row: PostCategory, title: string, slug: string) => Promise<void>
  onI18n: () => void
  onDelete: () => void
}) {
  const { t } = useTranslation()
  const [title, setTitle] = useState(row.title)
  const [slug, setSlug] = useState(row.slug)

  useEffect(() => setTitle(row.title), [row.title])
  useEffect(() => setSlug(row.slug), [row.slug])

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => void onSave(row, title, slug)}
        aria-label={t('plugin_website.post.categoryTitle')}
        className="min-w-0 flex-1 basis-32 sm:w-40 sm:flex-none"
        maxLength={100}
      />
      <Input
        value={slug}
        onChange={(e) => setSlug(e.target.value)}
        aria-label={t('plugin_website.post.categorySlug')}
        className="min-w-0 flex-1 basis-32 font-mono sm:w-40 sm:flex-none"
        maxLength={64}
      />
      <div className="flex w-full items-center gap-1 sm:ms-auto sm:w-auto">
        <span className="num me-auto shrink-0 text-xs text-muted-foreground">
          {t('plugin_website.post.postsCount', { count: row.postCount })}
        </span>
        <Button variant="ghost" size="sm" className="h-11 sm:h-8" aria-label={t('plugin_website.post.categoryI18n')} onClick={onI18n}>
          <Globe aria-hidden="true" />
          {t('plugin_website.post.categoryI18n')}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-11 w-11 sm:h-9 sm:w-9"
          aria-label={t('common.save')}
          title={t('common.save')}
          onClick={() => void onSave(row, title, slug)}
        >
          <Pencil aria-hidden="true" />
        </Button>
        <Button variant="ghost" size="icon" className="h-11 w-11 text-destructive sm:h-9 sm:w-9" aria-label={t('common.delete')} onClick={onDelete}>
          <Trash2 aria-hidden="true" />
        </Button>
      </div>
    </div>
  )
}

/** 一行标签：只改名字，slug 不参与编辑——它是已分享链接的一部分。 */
function TagRow({
  row, onSave, onDelete,
}: {
  row: PostTag
  onSave: (row: PostTag, name: string) => Promise<void>
  onDelete: () => void
}) {
  const { t } = useTranslation()
  const [name, setName] = useState(row.name)

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => void onSave(row, name)}
        aria-label={t('plugin_website.post.tags')}
        className="min-w-0 flex-1 basis-32 sm:w-40 sm:flex-none"
        maxLength={64}
      />
      <span className="num ms-auto shrink-0 text-xs text-muted-foreground">
        {t('plugin_website.post.postsCount', { count: row.postCount })}
      </span>
      <Button variant="ghost" size="icon" className="h-11 w-11 sm:h-9 sm:w-9" aria-label={t('common.save')} onClick={() => void onSave(row, name)}>
        <Pencil aria-hidden="true" />
      </Button>
      <Button variant="ghost" size="icon" className="h-11 w-11 text-destructive sm:h-9 sm:w-9" aria-label={t('common.delete')} onClick={onDelete}>
        <Trash2 aria-hidden="true" />
      </Button>
    </div>
  )
}

/**
 * 新闻版本历史弹窗（同 workflow 的 DefVersionsDialog 范式）：
 * 列表只有元数据；预览展开时单独拉那一条的正文，按「标题/摘要 + 字数」给信号，
 * 不把整篇 HTML 上屏。回滚是破坏性动作，确认后才走——它会把当前内容先归档，
 * 版本继续递增，回滚本身还能再回滚。
 */
function PostVersionsDialog({ post, onClose }: { post: SitePost | null; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const confirm = useConfirm()
  const rollback = useRollbackPost()
  const { data: versions = [], isLoading } = usePostVersions(post?.id)
  const [detail, setDetail] = useState<PostVersionDetail | null>(null)
  const [loadingVer, setLoadingVer] = useState<number | null>(null)

  const onPreview = async (version: number) => {
    if (!post) return
    if (detail?.version === version) {
      setDetail(null)
      return
    }
    setLoadingVer(version)
    try {
      setDetail(await fetchPostVersion(post.id, version))
    } catch {
      // 服务端原因由 http 拦截器统一弹出
    } finally {
      setLoadingVer(null)
    }
  }

  const onRollback = async (version: number) => {
    if (!post) return
    if (!(await confirm({ destructive: true, description: t('plugin_website.post.rollbackConfirm', { version }) }))) return
    try {
      await rollback.mutateAsync({ id: post.id, version })
      setDetail(null)
      toast.success(t('plugin_website.post.rollbackDone', { version }))
    } catch {
      // 同上：拦截器已经把服务端原因说过了
    }
  }

  return (
    <ResponsiveDialog
      open={!!post}
      onOpenChange={(o) => !o && onClose()}
      title={`${t('plugin_website.post.versions')} · ${post?.title ?? ''}`}
      description={t('plugin_website.post.versionsHint', { max: MAX_POST_VERSIONS })}
      size="lg"
      footer={
        <Button variant="outline" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      {isLoading ? <p className="text-sm text-muted-foreground">{t('common.loading')}</p> : null}
      {!isLoading && versions.length === 0 ? (
        <EmptyState title={t('plugin_website.post.versionsEmpty')} />
      ) : null}
      <ul className="flex flex-col divide-y">
        {versions.map((v) => (
          <li key={v.version} className="flex flex-col gap-1 py-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="num w-12 shrink-0 font-medium">v{v.version}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{v.title}</span>
              {v.createdBy ? <span className="max-w-32 truncate text-xs text-muted-foreground">{v.createdBy}</span> : null}
              <span className="num text-xs text-muted-foreground">{formatTime(v.createdAt, i18n.language)}</span>
              <Button variant="ghost" size="sm" disabled={loadingVer === v.version} onClick={() => void onPreview(v.version)}>
                {detail?.version === v.version
                  ? t('plugin_website.post.hideVersion')
                  : loadingVer === v.version
                    ? t('common.loading')
                    : t('plugin_website.post.previewVersion')}
              </Button>
              <Button variant="outline" size="sm" disabled={rollback.isPending} onClick={() => void onRollback(v.version)}>
                {t('plugin_website.post.rollbackVersion')}
              </Button>
            </div>
            {detail?.version === v.version ? (
              <div className="rounded-md border border-border bg-muted/40 p-3 text-xs">
                <p className="font-medium text-foreground">{detail.title}</p>
                {detail.summary ? <p className="mt-1 text-muted-foreground">{detail.summary}</p> : null}
                <p className="num mt-1 text-muted-foreground">{t('plugin_website.post.versionWords', { count: detail.words })}</p>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </ResponsiveDialog>
  )
}

export default function PostPage() {
  const { t } = useTranslation()
  const { has } = usePermission()
  const confirm = useConfirm()
  const { start: startExportJob } = useAsyncJob()
  // 预取字段 schema：点「新建/编辑」时直接命中缓存，不再先闪一个加载弹窗。
  useI18nSchema('post')
  const { data: languages = [] } = useLanguages()
  const { data: categories = [] } = useCategories()
  const [draft, setDraft] = useState<ContentDraft>({})
  const [filters, setFilters] = useState<ContentQuery>({})
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  // 表头排序：与筛选分开存；默认「最近更新在前」（与后端回退一致）
  const { sort, desc, sortProp } = useHeaderSort('updated_at', true, () => setPage(1))
  const [selected, setSelected] = useState<string[]>([])
  const { data, isLoading, isError, refetch, isFetching } = usePosts({ ...filters, page, pageSize, sort, desc })
  const extraLocales = languages.filter((l) => !l.default)
  const remove = useDeletePost()
  const removeBatch = useDeletePosts()
  const setStatus = useSetPostStatus()
  const copy = useCopyPost()
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<SitePost | null>(null)
  const [catOpen, setCatOpen] = useState(false)
  // 版本历史弹窗挂在被点的那一行上；null = 关闭。
  const [versionsOf, setVersionsOf] = useState<SitePost | null>(null)
  const [exporting, setExporting] = useState(false)
  // 点译文徽标直接定位到那门语言；nonce 让「重复点同一个语言」也能重新触发定位。
  const [focus, setFocus] = useState<{ code: string; nonce: number } | null>(null)

  const openAt = (row: SitePost | null, code?: string) => {
    setEditing(row)
    setFocus(code ? { code, nonce: Date.now() } : null)
    setFormOpen(true)
  }

  // 按 id 删：勾选可以跨页，用当前页的行反查只会删掉本页那几条。
  const onDelete = async (ids: string[]) => {
    const name = ids.length === 1 ? (data?.list.find((r) => r.id === ids[0])?.title ?? '') : ''
    if (
      await confirm({
        destructive: true,
        description: name
          ? t('plugin_website.post.deleteConfirm', { name })
          : t('plugin_website.post.deleteBatchConfirm', { count: ids.length }),
      })
    ) {
      try {
        if (ids.length === 1) await remove.mutateAsync(ids[0])
        else await removeBatch.mutateAsync(ids)
        setSelected((s) => s.filter((id) => !ids.includes(id)))
        toast.success(t('common.operateSuccess'))
      } catch {
        // 同上：拦截器已经把服务端原因说过了
      }
    }
  }

  // 批量发布/下线后要清选择：列表一刷新，选中的行可能已经不在了。
  const applyStatus = async (ids: string[], status: 'published' | 'draft') => {
    try {
      await setStatus.mutateAsync({ ids, status })
      setSelected([])
      toast.success(t('common.operateSuccess'))
    } catch {
      // 服务端原因由 http 拦截器统一弹出，这里再补一条「操作失败」就是同一件事说两遍
    }
  }

  const onPreview = async (row: SitePost) => {
    try {
      const url = await fetchPostPreview(row.id)
      window.open(url, '_blank', 'noopener')
    } catch {
      // 服务端原因由 http 拦截器统一弹出，这里再补一条「操作失败」就是同一件事说两遍
    }
  }

  const onCopy = async (row: SitePost) => {
    try {
      const fresh = await copy.mutateAsync(row.id)
      toast.success(t('plugin_website.post.copied', { slug: fresh.slug }))
    } catch {
      // 服务端原因由 http 拦截器统一弹出，这里再补一条「操作失败」就是同一件事说两遍
    }
  }

  // 导出沿用当前筛选（不是当前页）：统一走异步任务，提交后由 useAsyncJob
  // 提示「已提交到导出中心」，进度与下载都在导出中心看。
  const onExport = async () => {
    setExporting(true)
    try {
      await startExportJob(() =>
        createPostExportJob({ keyword: filters.keyword, status: filters.status, categoryIds: filters.categoryIds }),
      )
    } catch {
      // 服务端原因由 http 拦截器统一弹出，这里再补一条「操作失败」就是同一件事说两遍
    } finally {
      setExporting(false)
    }
  }

  const columns: Column<SitePost>[] = [
    {
      key: 'title',
      title: t('plugin_website.fields.postTitle'),
      sortKey: 'title',
      mobile: 'title',
      render: (r) => (
        <span className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
          {r.pinned ? <Badge variant="info">{t('plugin_website.post.pinnedTag')}</Badge> : null}
          <span className="min-w-0 max-w-[18rem] truncate" title={r.title}>
            {r.title}
          </span>
        </span>
      ),
    },
    {
      key: 'slug',
      title: t('plugin_website.fields.slug'),
      mobile: 'sub',
      render: (r) => (
        <span className="block max-w-48 truncate font-mono text-xs" title={`/news/${r.slug}`}>
          /news/{r.slug}
        </span>
      ),
    },
    {
      key: 'categories',
      title: t('plugin_website.post.categoryColumn'),
      // 分类多时只露前两枚、其余收进「+N」：行高不随分类数乱涨，全量名单悬停可看
      render: (r) => {
        const list = r.categories ?? []
        if (!list.length) return <span className="text-muted-foreground">—</span>
        return (
          <div className="flex max-w-56 flex-wrap gap-1" title={list.map((c) => c.title).join(t('common.listSeparator'))}>
            {list.slice(0, 2).map((c) => (
              <Badge key={c.id} variant="outline">{c.title}</Badge>
            ))}
            {list.length > 2 ? <Badge variant="secondary">+{list.length - 2}</Badge> : null}
          </div>
        )
      },
    },
    {
      key: 'tags',
      title: t('plugin_website.post.tags'),
      // 标签自由生长（上限 20 个），手机卡片里两列徽标会把主标题挤没，只在桌面给出
      mobile: 'hidden',
      render: (r) => {
        const list = r.tags ?? []
        if (!list.length) return <span className="text-muted-foreground">—</span>
        return (
          <div className="flex max-w-56 flex-wrap gap-1" title={list.map((x) => `#${x.name}`).join(t('common.listSeparator'))}>
            {list.slice(0, 2).map((x) => (
              <Badge key={x.id} variant="outline">{x.name}</Badge>
            ))}
            {list.length > 2 ? <Badge variant="secondary">+{list.length - 2}</Badge> : null}
          </div>
        )
      },
    },
    {
      key: 'i18n',
      title: t('plugin_website.i18n.status'),
      render: (r) => <TranslationStatus value={r.i18nJson} fields={['title', 'summary', 'seoTitle', 'seoDesc', 'content']} onFocus={(code) => openAt(r, code)} />,
    },
    {
      key: 'views',
      title: t('plugin_website.fields.views'),
      align: 'end',
      width: 96,
      sortKey: 'views',
      render: (r) => <span className="num text-muted-foreground">{r.views}</span>,
    },
    {
      key: 'published',
      title: t('plugin_website.fields.published'),
      render: (r) => (
        <div className="flex flex-col items-start gap-1">
          {statusBadge(r, t)}
          {isScheduled(r) ? <span className="text-xs text-muted-foreground">{t('plugin_website.post.scheduledHint')}</span> : null}
        </div>
      ),
    },
  ]

  return (
    // 满高布局（模板 products 页）：整页撑满主区，表格内部滚动、分页钉底
    <PageContainer className="h-full min-h-0">
      <PageHeader title={t('plugin_website.post.title')} description={t('plugin_website.post.desc')} />
      <FilterBar
        onSearch={() => { setFilters(toContentQuery(draft)); setPage(1); setSelected([]) }}
        onReset={() => { setDraft({}); setFilters({}); setPage(1); setSelected([]) }}
      >
        <Input
          className="md:w-56"
          value={draft.keyword ?? ''}
          onChange={(e) => setDraft((d) => ({ ...d, keyword: e.target.value }))}
          placeholder={t('plugin_website.searchPlaceholder')}
          aria-label={t('common.keyword')}
        />
        <OptionPicker
          title={t('plugin_website.fields.published')}
          value={draft.status ?? []}
          onChange={(v) => setDraft((d) => ({ ...d, status: v.length ? v : undefined }))}
          options={[
            { value: 'published', label: t('plugin_website.publishedOn') },
            { value: 'scheduled', label: t('plugin_website.post.scheduled') },
            { value: 'draft', label: t('plugin_website.publishedOff') },
          ]}
          className="md:w-44"
          placeholder={t('plugin_website.fields.published')}
        />
        {categories.length ? (
          <OptionPicker
            title={t('plugin_website.post.categoryFilter')}
            value={draft.categoryIds ?? []}
            onChange={(v) => setDraft((d) => ({ ...d, categoryIds: v.length ? v : undefined }))}
            options={categories.map((c) => ({ value: c.id, label: c.title }))}
            className="md:w-44"
            placeholder={t('plugin_website.post.categoryFilter')}
            searchable
          />
        ) : null}
        {extraLocales.length ? (
          <OptionPicker
            title={t('plugin_website.i18n.filterLabel')}
            value={draft.missing ?? []}
            onChange={(v) => setDraft((d) => ({ ...d, missing: v.length ? v : undefined }))}
            options={extraLocales.map((l) => ({
              value: l.code,
              // 触发器标题「缺译」已说明语义，选项只留语言名——「English：无译文」是状态短语，当选项标签读着别扭
              label: l.label,
            }))}
            className="md:w-52"
            placeholder={t('plugin_website.i18n.filterLabel')}
          />
        ) : null}
      </FilterBar>
      <DataTable
        fill
        className="min-h-0 flex-1"
        columns={columns}
        data={data?.list ?? []}
        rowKey="id"
        loading={isLoading}
        isError={isError}
        onRetry={() => void refetch()}
        retrying={isFetching}
        hasFilters={hasActiveFilterValues(filters)}
        sort={sortProp}
        columnSettingsKey="plugin-website-posts"
        pagination={{
          page,
          pageSize,
          total: data?.total ?? 0,
          onChange: (p, s) => { setPage(p); setPageSize(s) },
        }}
        emptyText={t('plugin_website.empty')}
        toolbar={
          <Can perm="website:post">
            <Button onClick={() => openAt(null)}>
              <Plus aria-hidden="true" />
              {t('plugin_website.post.create')}
            </Button>
            <Button variant="outline" onClick={() => setCatOpen(true)}>{t('plugin_website.post.manageCategories')}</Button>
            <Button variant="outline" onClick={() => void onExport()} disabled={exporting}>
              <Download aria-hidden="true" />
              {t('common.export')}
            </Button>
          </Can>
        }
        selection={{ selected, onChange: setSelected }}
        batchActions={(ids) => (
          <Can perm="website:post">
            <Button variant="outline" size="sm" onClick={() => void applyStatus(ids, 'published')}>
              {t('plugin_website.post.publishBatch')}
            </Button>
            <Button variant="outline" size="sm" onClick={() => void applyStatus(ids, 'draft')}>
              {t('plugin_website.post.offlineBatch')}
            </Button>
            <Button variant="destructive" size="sm" onClick={() => void onDelete(ids)}>
              <Trash2 aria-hidden="true" />
              {t('common.delete')}
            </Button>
          </Can>
        )}
        rowActions={(row) => has('website:post') ? (
          <RowActions
            primaryKey="edit"
            actions={[
              ...(row.published && !isScheduled(row) ? [{
                key: 'view-site',
                label: t('plugin_website.viewSite'),
                icon: <ExternalLink aria-hidden="true" />,
                href: `/news/${row.slug}`,
                external: true,
              }] : []),
              {
                key: 'preview',
                label: t('plugin_website.post.preview'),
                icon: <Eye aria-hidden="true" />,
                onSelect: () => void onPreview(row),
              },
              {
                key: 'copy',
                label: t('plugin_website.post.copy'),
                icon: <Copy aria-hidden="true" />,
                onSelect: () => void onCopy(row),
              },
              {
                key: 'edit',
                label: t('common.edit'),
                icon: <Pencil aria-hidden="true" />,
                onSelect: () => openAt(row),
              },
              {
                key: 'versions',
                label: t('plugin_website.post.versions'),
                icon: <History aria-hidden="true" />,
                onSelect: () => setVersionsOf(row),
              },
              {
                key: 'delete',
                label: t('common.delete'),
                icon: <Trash2 aria-hidden="true" />,
                destructive: true,
                onSelect: () => void onDelete([row.id]),
              },
            ]}
          />
        ) : null}
      />
      {formOpen && (
        <PostFormDialog
          key={`${editing?.id ?? 'new'}-${focus?.code ?? ''}-${focus?.nonce ?? 0}`}
          onOpenChange={setFormOpen}
          editing={editing}
          initialLocale={focus?.code}
          onManageCategories={() => setCatOpen(true)}
        />
      )}
      {catOpen && <TaxonomyManager onOpenChange={setCatOpen} />}
      {/* 条件挂载：每次打开都是新状态，上一篇的正文预览不会串到下一篇 */}
      {versionsOf && <PostVersionsDialog post={versionsOf} onClose={() => setVersionsOf(null)} />}
    </PageContainer>
  )
}
