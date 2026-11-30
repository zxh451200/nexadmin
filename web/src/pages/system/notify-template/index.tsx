import { useState } from 'react';
import { Button, Card, Form, Input, message, Modal, Popconfirm, Select, Space, Switch, Table, Tag } from 'antd';
import { PlusOutlined, EditOutlined, DeleteOutlined } from '@ant-design/icons';
import { useRequest } from 'ahooks';
import { request } from '@/framework/request';

interface Template {
  id: number;
  code: string;
  name: string;
  channel: string;
  subject: string;
  content: string;
  variables: string;
  status: number;
  remark: string;
  created_at: string;
}

const channelMap: Record<string, { label: string; color: string }> = {
  sms: { label: '短信', color: 'blue' },
  email: { label: '邮件', color: 'green' },
  wechat: { label: '微信', color: 'orange' },
};

export default function NotifyTemplatePage() {
  const [form] = Form.useForm();
  const [searchForm] = Form.useForm();
  const [open, setOpen] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [params, setParams] = useState({ page: 1, page_size: 20, channel: '', keyword: '' });

  const { data, loading, refresh } = useRequest(
    () => request.get('/api/notify-templates', { params }),
    { refreshDeps: [params] }
  );

  const { run: save, loading: saving } = useRequest(
    (values: any) => editId
      ? request.put(`/api/notify-templates/${editId}`, values)
      : request.post('/api/notify-templates', values),
    { manual: true, onSuccess: () => { message.success('保存成功'); setOpen(false); refresh(); } }
  );

  const { run: del } = useRequest(
    (id: number) => request.delete(`/api/notify-templates/${id}`),
    { manual: true, onSuccess: () => { message.success('删除成功'); refresh(); } }
  );

  const { run: updateStatus } = useRequest(
    (id: number, status: number) => request.patch(`/api/notify-templates/${id}/status`, { status }),
    { manual: true, onSuccess: () => { message.success('状态更新成功'); refresh(); } }
  );

  const columns = [
    { title: '模板编码', dataIndex: 'code', width: 150 },
    { title: '模板名称', dataIndex: 'name', width: 180 },
    { title: '渠道', dataIndex: 'channel', width: 80, render: (v: string) => <Tag color={channelMap[v]?.color}>{channelMap[v]?.label || v}</Tag> },
    { title: '主题', dataIndex: 'subject', width: 200, ellipsis: true },
    { title: '状态', dataIndex: 'status', width: 80, render: (v: number, r: Template) => <Switch checked={v === 1} onChange={(c) => updateStatus(r.id, c ? 1 : 0)} /> },
    { title: '创建时间', dataIndex: 'created_at', width: 180 },
    {
      title: '操作', width: 120, render: (_: any, r: Template) => (
        <Space>
          <Button type="link" size="small" icon={<EditOutlined />} onClick={() => { setEditId(r.id); form.setFieldsValue(r); setOpen(true); }}>编辑</Button>
          <Popconfirm title="确定删除？" onConfirm={() => del(r.id)}><Button type="link" size="small" danger icon={<DeleteOutlined />}>删除</Button></Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <Card>
      <Form form={searchForm} layout="inline" style={{ marginBottom: 16 }} onFinish={(v) => setParams({ ...params, ...v, page: 1 })}>
        <Form.Item name="channel"><Select placeholder="渠道" allowClear style={{ width: 120 }} options={[{ value: 'sms', label: '短信' }, { value: 'email', label: '邮件' }, { value: 'wechat', label: '微信' }]} /></Form.Item>
        <Form.Item name="keyword"><Input placeholder="编码/名称" allowClear /></Form.Item>
        <Form.Item><Button type="primary" htmlType="submit">搜索</Button></Form.Item>
        <Form.Item><Button icon={<PlusOutlined />} onClick={() => { setEditId(null); form.resetFields(); setOpen(true); }}>新增</Button></Form.Item>
      </Form>
      <Table rowKey="id" columns={columns} dataSource={data?.data?.list || []} loading={loading}
        pagination={{ current: params.page, pageSize: params.page_size, total: data?.data?.total || 0, onChange: (p, s) => setParams({ ...params, page: p, page_size: s }) }} />
      <Modal title={editId ? '编辑模板' : '新增模板'} open={open} onCancel={() => setOpen(false)} onOk={() => form.submit()} confirmLoading={saving} width={700}>
        <Form form={form} layout="vertical" onFinish={save}>
          <Form.Item name="code" label="模板编码" rules={[{ required: true }]}><Input disabled={!!editId} /></Form.Item>
          <Form.Item name="name" label="模板名称" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="channel" label="渠道" rules={[{ required: true }]}><Select options={[{ value: 'sms', label: '短信' }, { value: 'email', label: '邮件' }, { value: 'wechat', label: '微信' }]} /></Form.Item>
          <Form.Item name="subject" label="邮件主题"><Input /></Form.Item>
          <Form.Item name="content" label="模板内容" rules={[{ required: true }]}><Input.TextArea rows={6} placeholder="支持 {{.变量名}} 占位符" /></Form.Item>
          <Form.Item name="variables" label="变量说明"><Input.TextArea rows={2} placeholder='JSON格式，如 {"name":"用户名","code":"验证码"}' /></Form.Item>
          <Form.Item name="remark" label="备注"><Input.TextArea rows={2} /></Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}
