import { useState } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { DataTable, type Column } from '@/framework/components/DataTable'
import { FormGrid } from '@/framework/components/FormLayout'
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { api } from '@/framework/request/http'
import type { Page } from '@/framework/request/types'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { Label } from '@/framework/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/framework/ui/select'
import { Textarea } from '@/framework/ui/textarea'

interface Template {
  id: string
  code: string
  name: string
  channel: string
  subject: string
  content: string
  variables: string
  status: number
  remark: string
  createdAt: string
}

type FormValues = Omit<Template, 'id' | 'status' | 'createdAt'>
const emptyForm: FormValues = { code: '', name: '', channel: 'sms', subject: '', content: '', variables: '', remark: '' }
const CHANNELS = [
  { value: 'sms', labelKey: 'notifyTemplate.channelSms' },
  { value: 'email', labelKey: 'notifyTemplate.channelEmail' },
  { value: 'wechat', labelKey: 'notifyTemplate.channelWechat' },
]

const QUERY_KEY = ['notify-templates'] as const

export default function NotifyTemplatePage() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [keyword, setKeyword] = useState('')
  const [channel, setChannel] = useState('')
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<Template | null>(null)
  const [form, setForm] = useState<FormValues>(emptyForm)

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: [...QUERY_KEY, page, pageSize, keyword, channel],
    queryFn: () => api.get<Page<Template>>('/notify-templates', { page, pageSize, keyword: keyword || undefined, channel: channel || undefined }),
    placeholderData: keepPreviousData,
  })

  const save = useMutation({
    mutationFn: ({ id, values }: { id?: string; values: FormValues }) =>
      id ? api.put<null>(`/notify-templates/${id}`, values) : api.post<null>('/notify-templates', values),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: QUERY_KEY })
      setOpen(false)
      toast.success(t('common.saveSuccess', { defaultValue: '保存成功' }))
    },
  })

  const remove = useMutation({
    mutationFn: (id: string) => api.del<null>(`/notify-templates/${id}`),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: QUERY_KEY })
      toast.success(t('common.deleteSuccess', { defaultValue: '删除成功' }))
    },
  })

  const toggle = useMutation({
    mutationFn: ({ id, status }: { id: string; status: number }) => api.put<null>(`/notify-templates/${id}/status`, { status }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: QUERY_KEY })
    },
  })

  const columns: Column<Template>[] = [
    { key: 'code', title: t('notifyTemplate.code', { defaultValue: '模板编码' }), mobile: 'title' },
    { key: 'name', title: t('notifyTemplate.name', { defaultValue: '模板名称' }), mobile: 'sub' },
    {
      key: 'channel',
      title: t('notifyTemplate.channel', { defaultValue: '渠道' }),
      render: (r) => t(CHANNELS.find((c) => c.value === r.channel)?.labelKey ?? r.channel),
    },
    { key: 'subject', title: t('notifyTemplate.subject', { defaultValue: '主题' }), mobile: 'hidden' },
    {
      key: 'status',
      title: t('common.status', { defaultValue: '状态' }),
      render: (r) => (
        <Button variant="ghost" size="sm" onClick={() => toggle.mutate({ id: r.id, status: r.status === 1 ? 0 : 1 })}>
          {r.status === 1 ? t('common.enabled', { defaultValue: '启用' }) : t('common.disabled', { defaultValue: '禁用' })}
        </Button>
      ),
    },
    { key: 'createdAt', title: t('common.createdAt', { defaultValue: '创建时间' }), mobile: 'hidden' },
    {
      key: 'actions',
      title: t('common.actions', { defaultValue: '操作' }),
      render: (r) => (
        <div className="flex gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setEditing(r)
              setForm({
                code: r.code,
                name: r.name,
                channel: r.channel,
                subject: r.subject,
                content: r.content,
                variables: r.variables,
                remark: r.remark,
              })
              setOpen(true)
            }}
          >
            <Pencil aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="sm" onClick={() => remove.mutate(r.id)}>
            <Trash2 aria-hidden="true" className="text-destructive" />
          </Button>
        </div>
      ),
    },
  ]

  const set = (key: keyof FormValues, value: string) => setForm((prev) => ({ ...prev, [key]: value }))

  return (
    <PageContainer>
      <PageHeader
        title={t('notifyTemplate.menu', { defaultValue: '通知模板' })}
        description={t('notifyTemplate.description', { defaultValue: '管理各渠道的通知模板与变量占位符' })}
        actions={
          <Button
            onClick={() => {
              setEditing(null)
              setForm(emptyForm)
              setOpen(true)
            }}
          >
            <Plus aria-hidden="true" />
            {t('common.add', { defaultValue: '新增' })}
          </Button>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <Select value={channel} onValueChange={(v) => { setChannel(v === 'all' ? '' : v); setPage(1) }}>
          <SelectTrigger className="w-32">
            <SelectValue placeholder={t('notifyTemplate.channel', { defaultValue: '渠道' })} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('common.all', { defaultValue: '全部' })}</SelectItem>
            {CHANNELS.map((c) => (
              <SelectItem key={c.value} value={c.value}>{t(c.labelKey)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input
          className="w-48"
          placeholder={t('notifyTemplate.searchPlaceholder', { defaultValue: '编码/名称' })}
          value={keyword}
          onChange={(e) => { setKeyword(e.target.value); setPage(1) }}
        />
      </div>
      <DataTable<Template>
        columns={columns}
        data={data?.list ?? []}
        rowKey="id"
        loading={isLoading}
        isError={isError}
        onRetry={() => void refetch()}
        pagination={{ page, pageSize, total: data?.total ?? 0, onChange: (p, s) => { setPage(p); setPageSize(s) } }}
      />
      <ResponsiveDialog
        open={open}
        onOpenChange={setOpen}
        side="right"
        title={editing ? t('notifyTemplate.edit', { defaultValue: '编辑模板' }) : t('notifyTemplate.add', { defaultValue: '新增模板' })}
      >
        <FormGrid>
          <div className="space-y-1">
            <Label>{t('notifyTemplate.code', { defaultValue: '模板编码' })}</Label>
            <Input value={form.code} disabled={!!editing} onChange={(e) => set('code', e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>{t('notifyTemplate.name', { defaultValue: '模板名称' })}</Label>
            <Input value={form.name} onChange={(e) => set('name', e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>{t('notifyTemplate.channel', { defaultValue: '渠道' })}</Label>
            <Select value={form.channel} onValueChange={(v) => set('channel', v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {CHANNELS.map((c) => <SelectItem key={c.value} value={c.value}>{t(c.labelKey)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>{t('notifyTemplate.subject', { defaultValue: '主题' })}</Label>
            <Input value={form.subject} onChange={(e) => set('subject', e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>{t('notifyTemplate.content', { defaultValue: '模板内容' })}</Label>
            <Textarea rows={6} value={form.content} onChange={(e) => set('content', e.target.value)} placeholder={t('notifyTemplate.contentPlaceholder')} />
          </div>
          <div className="space-y-1">
            <Label>{t('notifyTemplate.variables', { defaultValue: '变量说明' })}</Label>
            <Textarea rows={2} value={form.variables} onChange={(e) => set('variables', e.target.value)} placeholder={t('notifyTemplate.variablesPlaceholder')} />
          </div>
          <div className="space-y-1">
            <Label>{t('common.remark', { defaultValue: '备注' })}</Label>
            <Textarea rows={2} value={form.remark} onChange={(e) => set('remark', e.target.value)} />
          </div>
          <Button className="w-full" disabled={save.isPending} onClick={() => save.mutate({ id: editing?.id, values: form })}>
            {t('common.save', { defaultValue: '保存' })}
          </Button>
        </FormGrid>
      </ResponsiveDialog>
    </PageContainer>
  )
}
