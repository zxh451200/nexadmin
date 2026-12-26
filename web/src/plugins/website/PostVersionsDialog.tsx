import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { EmptyState } from '@/framework/components/EmptyState'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Button } from '@/framework/ui/button'
import { formatTime } from './format'
import { MAX_POST_VERSIONS, fetchPostVersion, usePostVersions, useRollbackPost, type PostVersionDetail, type SitePost } from './api'

/**
 * 新闻版本历史弹窗（同 workflow 的 DefVersionsDialog 范式）：
 * 列表只有元数据；预览展开时单独拉那一条的正文，按「标题/摘要 + 字数」给信号，
 * 不把整篇 HTML 上屏。回滚是破坏性动作，确认后才走——它会把当前内容先归档，
 * 版本继续递增，回滚本身还能再回滚。
 */
export function PostVersionsDialog({ post, onClose }: { post: SitePost | null; onClose: () => void }) {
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
