import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useRequest } from 'ahooks'
import { Mail, Plus, Pencil, Trash2 } from 'lucide-react'
import { request } from '@/framework/request'
import { DataTable, type Column } from '@/framework/components/DataTable'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { FormGrid } from '@/framework/components/FormGrid'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { toast } from 'sonner'

interface Template {
  id: number
  code: string
  name: string
  channel: string
  subject: string
  content: string
  variables: string
  status: number
  remark: string
  created_at: string
}

const channelOptions = [
  { value: 'sms', label: '短信', color: 'blue' },
  { value: 'email', label: '邮件', color: 'green' },
  { value: 'wechat', label: '微信', color: 'orange' },
]

export default function NotifyTemplatePage() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [editId, setEditId] = useState<number | null>(null)
  const [form, setForm] = useState({ code: '', name: '', channel: 'sms', subject: '', content: '', variables: '', remark: '' })
  const [params, setParams] = useState({ page: 1, page_size: 20, channel: '', keyword: '' })

  const { data, loading, refresh } = useRequest(
    () => request.get<{ list: Template[]; total: number }>('/api/notify-templates', { params }),
    { refreshDeps: [params] }
  )

  const { run: save, loading: saving } = useRequest(
    () => editId
      ? request.put(`/api/notify-templates/${editId}`, form)
      : request.post('/api/notify-templates', form),
    { manual: true, onSuccess: () => { toast.success(t('common.saveSuccess')); setOpen(false); refresh() } }
  )

  const { run: del } = useRequest(
    (id: number) => request.delete(`/api/notify-templates/${id}`),
    { manual: true, onSuccess: () => { toast.success(t('common.deleteSuccess')); refresh() } }
  )

  const { run: updateStatus } = useRequest(
    (id: number, status: number) => request.patch(`/api/notify-templates/${id}/status`, { status }),
    { manual: true, onSuccess: () => { toast.success(t('common.success')); refresh() } }
  )

  const columns: Column<Template>[] = [
    { key: 'code', title: t('notifyTemplate.code'), width: 150 },
    { key: 'name', title: t('notifyTemplate.name'), width: 180 },
    { key: 'channel', title: t('notifyTemplate.channel'), width: 80, render: (v) => {
      const opt = channelOptions.find(o => o.value === v)
      return <Badge variant="outline">{opt?.label || v}</Badge>
    }},
    { key: 'subject', title: t('notifyTemplate.subject'), width: 200 },
    { key: 'status', title: t('common.status'), width: 80, render: (v, r) => (
      <Switch checked={v === 1} onCheckedChange={(c) => updateStatus(r.id, c ? 1 : 0)} />
    )},
    { key: 'created_at', title: t('common.createdAt'), width: 180 },
    { key: 'actions', title: t('common.actions'), width: 120, render: (_, r) => (
      <div className="flex gap-2">
        <Button variant="ghost" size="sm" onClick={() => { setEditId(r.id); setForm(r as any); setOpen(true) }}><Pencil className="h-4 w-4" /></Button>
        <Button variant="ghost" size="sm" onClick={() => del(r.id)}><Trash2 className="h-4 w-4 text-destructive" /></Button>
      </div>
    )},
  ]

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Select value={params.channel} onValueChange={(v) => setParams({ ...params, channel: v, page: 1 })}>
          <SelectTrigger className="w-32"><SelectValue placeholder={t('notifyTemplate.channel')} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="">全部</SelectItem>
            {channelOptions.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
          </SelectContent>
        </Select>
        <Input className="w-48" placeholder={t('notifyTemplate.searchPlaceholder')} value={params.keyword} onChange={(e) => setParams({ ...params, keyword: e.target.value, page: 1 })} />
        <Button onClick={() => { setEditId(null); setForm({ code: '', name: '', channel: 'sms', subject: '', content: '', variables: '', remark: '' }); setOpen(true) }}><Plus className="h-4 w-4 me-1" />{t('common.add')}</Button>
      </div>
      <DataTable columns={columns} data={data?.data?.list || []} loading={loading}
        pagination={{ current: params.page, pageSize: params.page_size, total: data?.data?.total || 0, onChange: (p, s) => setParams({ ...params, page: p, page_size: s }) }} />
      <ResponsiveDialog open={open} onOpenChange={setOpen} title={editId ? t('notifyTemplate.edit') : t('notifyTemplate.add')} side="right">
        <FormGrid>
          <div><Label>{t('notifyTemplate.code')}</Label><Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} disabled={!!editId} /></div>
          <div><Label>{t('notifyTemplate.name')}</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          <div><Label>{t('notifyTemplate.channel')}</Label>
            <Select value={form.channel} onValueChange={(v) => setForm({ ...form, channel: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{channelOptions.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div><Label>{t('notifyTemplate.subject')}</Label><Input value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} /></div>
          <div><Label>{t('notifyTemplate.content')}</Label><Textarea rows={6} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} placeholder="支持 {{.变量名}} 占位符" /></div>
          <div><Label>{t('notifyTemplate.variables')}</Label><Textarea rows={2} value={form.variables} onChange={(e) => setForm({ ...form, variables: e.target.value })} placeholder='JSON格式' /></div>
          <div><Label>{t('common.remark')}</Label><Textarea rows={2} value={form.remark} onChange={(e) => setForm({ ...form, remark: e.target.value })} /></div>
          <Button className="w-full" onClick={() => save()} disabled={saving}>{t('common.save')}</Button>
        </FormGrid>
      </ResponsiveDialog>
    </div>
  )
}
