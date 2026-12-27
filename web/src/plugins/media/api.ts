import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/framework/request/http'

export interface MediaStats {
  total: number
  done: number
  pending: number
}

export interface PendingImage {
  id: string
  name: string
  type: string
  size: number
  url: string
  createdAt: string
}

export type VideoProvider = 'cloudflare' | 'bunny' | 'aliyun' | 'tencent'

export interface VideoConfigView {
  enabled: boolean
  provider: VideoProvider
  keyA: string
  keyC: string
  hasKeyB: boolean
  /** false = 该厂商只支持登记已有视频，前端隐藏上传 */
  canUpload: boolean
}

export interface VideoConfigInput {
  enabled: boolean
  provider: VideoProvider
  keyA: string
  keyB: string
  keyC: string
}

export interface VideoItem {
  id: string
  name: string
  size: number
  provider: string
  videoId: string
  playbackUrl: string
  /** MP4 直链：可直接粘到富文本「插入视频」里（需在 Cloudflare 控制台开启允许下载） */
  downloadUrl: string
  status: string
  uploader: string
  createdAt: string
}

export function useMediaStats() {
  return useQuery({ queryKey: ['media', 'stats'], queryFn: () => api.get<MediaStats>('/plugins/media/stats') })
}

export function usePendingImages(page: number, pageSize: number, sort?: string, desc?: boolean) {
  return useQuery({
    queryKey: ['media', 'images', page, pageSize, sort ?? null, desc ?? null],
    queryFn: () => api.get<{ list: PendingImage[]; total: number }>('/plugins/media/images', { page, pageSize, sort, desc }),
    placeholderData: keepPreviousData,
  })
}

export function useVideoConfig() {
  return useQuery({ queryKey: ['media', 'video', 'config'], queryFn: () => api.get<VideoConfigView>('/plugins/media/video/config') })
}

export function useSaveVideoConfig() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: VideoConfigInput) => api.put<VideoConfigView>('/plugins/media/video/config', body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['media', 'video'] }),
  })
}

export function useVideos(page: number, pageSize: number, sort?: string, desc?: boolean) {
  return useQuery({
    queryKey: ['media', 'video', 'assets', page, pageSize, sort ?? null, desc ?? null],
    queryFn: () => api.get<{ list: VideoItem[]; total: number }>('/plugins/media/video/assets', { page, pageSize, sort, desc }),
    placeholderData: keepPreviousData,
  })
}

/** 申请一次性直传地址；文件直传厂商，不经过本站存储。 */
export function createVideoUpload(name: string) {
  return api.post<{ uploadUrl: string; headers: Record<string, string>; videoId: string; playbackUrl: string }>(
    '/plugins/media/video/upload',
    { name, size: 0 },
  )
}

export function saveVideo(body: { videoId: string; name: string; size: number }) {
  return api.post<VideoItem>('/plugins/media/video/assets', body)
}

export function deleteVideo(id: string) {
  return api.del(`/plugins/media/video/assets/${id}`)
}

/**
 * 批量删除视频台账（DELETE /plugins/media/video/assets?ids=）：与单条同口径，只删本机这一行——
 * 本插件不落原片也不转码，厂商侧资产仍需在厂商控制台清理。
 * 越权 / 已不存在的 id 不计入实删数，所以 deleted 可能少于提交的条数。
 * 路径写死成字面量：scripts/contract_check 靠静态解析核对前后端契约。
 */
export function deleteVideosBatch(ids: string[]) {
  return api.del<{ deleted: number }>('/plugins/media/video/assets', { ids: ids.join(',') })
}
