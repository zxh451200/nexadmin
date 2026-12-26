import { useEffect, useState } from 'react'
import { CircleAlert, CircleCheck, Download, Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { FileDropField } from '@/framework/components/FileDropField'
import { saveBlob } from '@/framework/components/export/csv'
import { Button } from '@/framework/ui/button'
import { Label } from '@/framework/ui/label'
import { fetchProductImportJob, fetchProductImportTemplate, PRODUCT_IMPORT_SOURCE, useRunProductImport, type ProductImportJob } from './api'

/**
 * 产品导入弹窗（页内完成，不跳导入中心）：模板下载、文件上传、进度与逐行失败清单。
 * 执行走通用导入中心接口（source=website_products）：行数少同步完成，多时后台跑、这里轮询。
 */
export function ProductImportDialog({ onOpenChange }: { onOpenChange: (v: boolean) => void }) {
  const { t } = useTranslation()
  const run = useRunProductImport()
  const [file, setFile] = useState<File | null>(null)
  const [job, setJob] = useState<ProductImportJob | null>(null)
  const running = job?.status === 'pending' || job?.status === 'running'
  // 后台任务未结束前每 2s 轮询台账；结束时把最终数据换上（错误明细随单条任务返回）。
  useEffect(() => {
    if (!running || !job) return
    const timer = setInterval(() => {
      void fetchProductImportJob(job.id)
        .then(setJob)
        .catch(() => undefined)
    }, 2000)
    return () => clearInterval(timer)
  }, [job, running])

  const downloadTemplate = async () => {
    try {
      const blob = await fetchProductImportTemplate(PRODUCT_IMPORT_SOURCE)
      saveBlob(`${t('plugin_website.product.import.templateFilename')}.csv`, blob)
    } catch {
      // 服务端原因由 http 拦截器统一弹出
    }
  }

  const start = async () => {
    if (!file) return
    try {
      setJob(await run.mutateAsync({ file, source: PRODUCT_IMPORT_SOURCE }))
    } catch {
      // 服务端原因（文件不合法、无导入权限等）由 http 拦截器统一弹出
    }
  }

  return (
    <ResponsiveDialog
      open
      onOpenChange={onOpenChange}
      size="md"
      title={t('plugin_website.product.import.title')}
      description={t('plugin_website.product.import.description')}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('common.close')}</Button>
          <Button onClick={() => void start()} disabled={!file || run.isPending || running}>
            {run.isPending || running ? t('common.loading') : t('plugin_website.product.import.start')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor="product-import-file">{t('plugin_website.product.import.file')}</Label>
            <Button type="button" variant="ghost" size="sm" className="-me-2 text-muted-foreground" onClick={() => void downloadTemplate()}>
              <Download aria-hidden="true" />
              {t('plugin_website.product.import.template')}
            </Button>
          </div>
          <FileDropField
            accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            labelledBy="product-import-file"
            files={file ? [file] : []}
            onChange={(fs) => {
              setFile(fs[0] ?? null)
              setJob(null)
            }}
          />
          <p className="text-xs leading-relaxed text-muted-foreground">{t('plugin_website.product.import.fileHint')}</p>
        </div>
        {job ? (
          <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-muted/50 p-3" role="status">
            <p className="flex items-center gap-2 text-sm font-medium text-foreground">
              {running ? (
                <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden="true" />
              ) : (job.errors?.length ?? 0) > 0 || job.status === 'failed' ? (
                <CircleAlert className="size-4 shrink-0 text-warning" aria-hidden="true" />
              ) : (
                <CircleCheck className="size-4 shrink-0 text-success" aria-hidden="true" />
              )}
              {running
                ? t('plugin_website.product.import.running')
                : job.status === 'failed'
                  ? t('plugin_website.product.import.failed')
                  : t('plugin_website.product.import.result', { ok: job.okRows, failed: job.failRows })}
            </p>
            {!running && (job.errors?.length ?? 0) > 0 ? (
              <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto text-sm text-destructive">
                {job.errors!.map((e) => (
                  <li key={e.row}>{t('plugin_website.product.import.errorRow', { row: e.row, message: e.message })}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
    </ResponsiveDialog>
  )
}
