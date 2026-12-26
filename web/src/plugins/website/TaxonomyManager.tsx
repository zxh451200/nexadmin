import { useCallback, useEffect, useState } from 'react'
import { Globe, Pencil, Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { LocaleFormActions, LocaleFormProvider, LocalizedField, LocaleFormHeader, useLocaleForm, type TranslateBatch } from '@/framework/components/i18n'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { EditorSchemaGate } from './EditorSchemaGate'
import { translateContent, useCategories, useDeleteCategory, useDeleteTag, useI18nSchema, useLanguages, useSaveCategory, useSaveTag, useTags, type PostCategory, type PostTag } from './api'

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
export function TaxonomyManager({ onOpenChange }: { onOpenChange: (v: boolean) => void }) {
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
