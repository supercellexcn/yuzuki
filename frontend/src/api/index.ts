import axios from 'axios'
import type {
  AppSettings,
  ScanJob,
  CoverJob,
  WorksResponse,
  WorkDetail,
  TagCount,
  ActorCount,
  CircleCount,
  SeriesCount,
  LoginResponse,
  AuthUser,
  LibraryPrefs,
  PlayRecord,
  PlaysResponse,
  FavoriteType,
  FavoritesGrouped,
  RecommendationResponse,
  RecommendationJob,
  AdminWork,
  AdminWorkDetail,
  AdminWorksResponse,
  AdminTag,
  AdminActor,
  AdminCircle,
  AdminSeries,
  AdminTagFilter,
  HiddenType,
  WallpaperKind,
  FsListResponse,
  FsDirNode,
  FsNode,
  FileOpsResponse,
} from './types'

const TOKEN_KEY = 'yuzuki_token'

export function getToken(): string {
  return localStorage.getItem(TOKEN_KEY) || ''
}
export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token)
}
export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY)
}

const http = axios.create({ baseURL: '/api', timeout: 30000 })

http.interceptors.request.use((config) => {
  const token = getToken()
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

http.interceptors.response.use(
  (r) => r,
  (error) => {
    // 登录接口的 401 不处理（由页面提示）
    const url = String(error.config?.url || '')
    if (error.response?.status === 401 && !url.includes('/auth/login')) {
      clearToken()
      if (!window.location.pathname.startsWith('/login')) {
        window.location.href = '/login'
      }
    }
    return Promise.reject(error)
  }
)

export async function getWorks(params: {
  q?: string
  cond?: string[]
  sort?: string
  order?: 'asc' | 'desc'
  page?: number
  pageSize?: number
}): Promise<WorksResponse> {
  const { data } = await http.get('/works', { params })
  return data
}

export async function getRandomWorks(params: {
  q?: string
  cond?: string[]
  count?: number
}): Promise<{ items: WorksResponse['items']; count: number }> {
  const { data } = await http.get('/works/random', { params })
  return data
}

export async function getWork(rj: string): Promise<WorkDetail> {
  const { data } = await http.get(`/works/${rj}`)
  return data
}

/** 把作品文件夹内的某张图片设为该作品的封面。 */
export async function setWorkCover(rj: string, fileId: number): Promise<{ ok: boolean }> {
  const { data } = await http.post(`/works/${rj}/cover`, { file_id: fileId })
  return data
}

export async function getTags(): Promise<TagCount[]> {
  const { data } = await http.get('/tags')
  return data
}

export async function getActors(): Promise<ActorCount[]> {
  const { data } = await http.get('/actors')
  return data
}

export async function getCircles(): Promise<CircleCount[]> {
  const { data } = await http.get('/circles')
  return data
}

export async function getSeries(): Promise<SeriesCount[]> {
  const { data } = await http.get('/series')
  return data
}

export async function getSettings(): Promise<AppSettings> {
  const { data } = await http.get('/settings')
  return data
}

export async function saveSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  const { data } = await http.put('/settings', patch)
  return data
}

// ---- 默认封面（作品无封面时兜底） ----
/** 上传默认封面（base64 图片数据 + 扩展名，≤50MB）。 */
export async function uploadDefaultCover(data: string, ext: string): Promise<{ ok: boolean; ext: string }> {
  const { data: res } = await http.post('/settings/default-cover', { data, ext })
  return res
}

export async function removeDefaultCover(): Promise<{ ok: boolean }> {
  const { data } = await http.delete('/settings/default-cover')
  return data
}

/** 默认封面是否已上传（HEAD 探测，不下载图片内容）。 */
/** 默认封面预览 URL（带 token）。 */
export function defaultCoverUrl(): string {
  return authedUrl('/api/settings/default-cover')
}

// ---- 壁纸（桌面端 / 移动端分别上传）----
/** 上传壁纸（base64 图片数据 + 扩展名，≤50MB）。 */
export async function uploadWallpaper(
  kind: WallpaperKind,
  data: string,
  ext: string
): Promise<{ ok: boolean; ext: string }> {
  const { data: res } = await http.post(`/settings/wallpaper/${kind}`, { data, ext })
  return res
}

export async function removeWallpaper(kind: WallpaperKind): Promise<{ ok: boolean }> {
  const { data } = await http.delete(`/settings/wallpaper/${kind}`)
  return data
}

/** 指定端是否已上传壁纸（HEAD 探测，不下载图片内容）。 */
export async function checkWallpaper(kind: WallpaperKind): Promise<boolean> {
  try {
    await http.head(`/settings/wallpaper/${kind}`)
    return true
  } catch {
    return false
  }
}

/** 壁纸图片 URL（带 token）；v 为破缓存的时间戳。 */
export function wallpaperUrl(kind: WallpaperKind, v?: number): string {
  const base = authedUrl(`/api/settings/wallpaper/${kind}`)
  if (!v) return base
  return `${base}${base.includes('?') ? '&' : '?'}v=${v}`
}

export async function startScan(): Promise<{ ok: boolean }> {
  const { data } = await http.post('/scan')
  return data
}

export async function getScanStatus(): Promise<ScanJob> {
  const { data } = await http.get('/scan/status')
  return data
}

/**
 * 任务状态推送的 SSE 地址（带 token）。
 *
 * 原生 EventSource 不能自定义请求头，所以这里走 `?token=` —— 后端 authMiddleware
 * 同时支持 Authorization 头和查询参数，鉴权语义一致。
 */
export function scanEventsUrl(): string {
  return authedUrl('/api/scan/events')
}

export async function pauseScan(): Promise<{ ok: boolean }> {
  const { data } = await http.post('/scan/pause')
  return data
}

export async function resumeScan(): Promise<{ ok: boolean }> {
  const { data } = await http.post('/scan/resume')
  return data
}

export async function startCoverRedownload(refreshStats = false): Promise<{ ok: boolean }> {
  const { data } = await http.post('/scan/redownload-covers', { refresh_stats: refreshStats })
  return data
}

export async function getCoverStatus(): Promise<CoverJob> {
  const { data } = await http.get('/scan/cover-status')
  return data
}

export async function resetLibrary(): Promise<{ ok: boolean; worksDeleted: number; coversDeleted: number }> {
  const { data } = await http.post('/scan/reset')
  return data
}

// ---- 登录 / 账户 ----
export async function login(username: string, password: string): Promise<LoginResponse> {
  const { data } = await http.post('/auth/login', { username, password })
  return data
}

export async function changePassword(old_password: string, new_password: string): Promise<{ ok: boolean }> {
  const { data } = await http.post('/auth/change-password', { old_password, new_password })
  return data
}

export async function getMe(): Promise<AuthUser> {
  const { data } = await http.get('/auth/me')
  return data
}

// ---- 播放历史 ----
export async function recordPlay(
  rj: string,
  fileId?: number | null
): Promise<{ ok: boolean; play_id: number }> {
  const { data } = await http.post('/plays', { rj, file_id: fileId ?? null })
  return data
}

/** 回写一条播放记录的实际播放时长（秒） */
export async function updatePlayDuration(playId: number, seconds: number): Promise<{ ok: boolean }> {
  const { data } = await http.post(`/plays/${playId}/duration`, { seconds })
  return data
}

export async function getRecentPlays(limit = 10, offset = 0): Promise<PlayRecord[]> {
  const { data } = await http.get('/plays/recent', { params: { limit, offset } })
  return data
}

export async function getPlays(page: number, pageSize: number): Promise<PlaysResponse> {
  const { data } = await http.get('/plays', { params: { page, pageSize } })
  return data
}

// ---- 相关推荐 ----
export async function getRecommendations(rj: string, limit?: number): Promise<RecommendationResponse> {
  const { data } = await http.get(`/works/${rj}/recommendations`, { params: { limit } })
  return data
}

export async function startRecommendationCalc(): Promise<{ ok: boolean }> {
  const { data } = await http.post('/recommendations/calc')
  return data
}

export async function getRecommendationStatus(): Promise<RecommendationJob> {
  const { data } = await http.get('/recommendations/status')
  return data
}

// ---- 收藏 ----
export async function getFavorites(): Promise<FavoritesGrouped> {
  const { data } = await http.get('/favorites')
  return data
}

export async function addFavorite(type: FavoriteType, value: string, extra?: string): Promise<{ ok: boolean; created: boolean }> {
  const { data } = await http.post('/favorites', { type, value, extra: extra ?? '' })
  return data
}

export async function removeFavorite(type: FavoriteType, value: string): Promise<{ ok: boolean; removed: number }> {
  const { data } = await http.delete('/favorites', { params: { type, value } })
  return data
}

// ---- 界面记忆 ----
export async function getPrefs(): Promise<LibraryPrefs> {
  const { data } = await http.get('/prefs')
  return data
}

export async function savePrefs(patch: Partial<LibraryPrefs>): Promise<LibraryPrefs> {
  const { data } = await http.put('/prefs', patch)
  return data
}

/**
 * 给封面 / 媒体这类由 <img>/<audio> 直接加载的 URL 追加 token。
 * 浏览器标签元素无法携带 Authorization 头，故用 query 参数鉴权。
 */
export function authedUrl(url: string): string {
  if (!url) return ''
  const token = getToken()
  if (!token) return url
  const sep = url.includes('?') ? '&' : '?'
  return `${url}${sep}token=${encodeURIComponent(token)}`
}

export function mediaUrl(rj: string, fileId: number): string {
  return authedUrl(`/api/media/${rj}/${fileId}`)
}

// ---- 管理功能 ----
export async function getAdminWorks(params: {
  q?: string
  tag?: string
  /** 逗号分隔的缺失项，命中「缺任意一项」的作品 */
  missing?: string
  /** 简繁翻译筛选：hans | hant | any | both（不传 = 不筛选） */
  trans?: string
  /** 排序字段：folder | rj | rj_hans | rj_hant（不传 = 最近入库优先） */
  sort?: string
  /** 排序方向：asc | desc */
  order?: 'asc' | 'desc'
  page?: number
  pageSize?: number
}): Promise<AdminWorksResponse> {
  const { data } = await http.get('/admin/works', { params })
  return data
}

export async function getAdminWork(rj: string): Promise<AdminWorkDetail> {
  const { data } = await http.get(`/admin/works/${rj}`)
  return data
}

export async function setAdminCover(rj: string, fileId: number): Promise<{ ok: boolean }> {
  const { data } = await http.post(`/admin/works/${rj}/cover`, { file_id: fileId })
  return data
}

export async function restoreAdminCover(rj: string): Promise<{ ok: boolean }> {
  const { data } = await http.post(`/admin/works/${rj}/cover/restore`)
  return data
}

/** 重新同步单个作品的元数据与封面（DLsite 优先，缺失时 HVDB 补；封面 DLsite 有就用 DLsite，否则用 HVDB）。 */
export async function syncAdminWork(rj: string): Promise<{ ok: boolean }> {
  const { data } = await http.post(`/admin/works/${rj}/sync`)
  return data
}

export async function setWorkHidden(rj: string, hidden: boolean): Promise<{ ok: boolean; hidden: boolean }> {
  const { data } = await http.post(`/admin/works/${rj}/hidden`, { hidden })
  return data
}

export async function addWorkTag(rj: string, name: string): Promise<{ ok: boolean; name: string; category: string }> {
  const { data } = await http.post(`/admin/works/${rj}/tags`, { name })
  return data
}

export async function removeWorkTag(rj: string, name: string, category: string): Promise<{ ok: boolean }> {
  const { data } = await http.delete(`/admin/works/${rj}/tags`, { params: { name, category } })
  return data
}

// ---- 文件操作（作品文件夹内） ----
export async function fsList(rj: string, rel = ''): Promise<FsListResponse> {
  const { data } = await http.get(`/admin/works/${rj}/fs`, { params: { path: rel } })
  return data
}

export async function fsDirTree(rj: string): Promise<{ root_name: string; children: FsDirNode[] }> {
  const { data } = await http.get(`/admin/works/${rj}/fs/tree`)
  return data
}

/** 完整层级树（含文件、大小与修改时间）：文件操作弹窗一次拿到整棵树 */
export async function fsFullTree(rj: string): Promise<{ root_name: string; children: FsNode[] }> {
  const { data } = await http.get(`/admin/works/${rj}/fs/tree`, { params: { files: 1 } })
  return data
}

/** 打包下载（文件 / 文件夹 / 多选）：浏览器无法直接下载文件夹，统一走 zip */
export function fsZipUrl(rj: string, rels: string[]): string {
  const q = new URLSearchParams()
  for (const rel of rels) q.append('path', rel)
  return authedUrl(`/api/admin/works/${rj}/fs/zip?${q.toString()}`)
}

export async function fsRename(rj: string, rel: string, name: string): Promise<{ ok: boolean; path: string }> {
  const { data } = await http.post(`/admin/works/${rj}/fs/rename`, { path: rel, name })
  return data
}

export async function fsMove(rj: string, rel: string, target: string): Promise<{ ok: boolean; path: string }> {
  const { data } = await http.post(`/admin/works/${rj}/fs/move`, { path: rel, target })
  return data
}

export async function fsCopy(rj: string, rel: string, target: string): Promise<{ ok: boolean; path: string }> {
  const { data } = await http.post(`/admin/works/${rj}/fs/copy`, { path: rel, target })
  return data
}

export function fsDownloadUrl(rj: string, rel: string): string {
  return authedUrl(`/api/admin/works/${rj}/fs/download?path=${encodeURIComponent(rel)}`)
}

/** 作品管理「操作日志」（全库）：可按 RJ / 操作类型筛选，分页返回 */
export async function getFileOps(params: {
  rj?: string
  op?: string
  page?: number
  pageSize?: number
}): Promise<FileOpsResponse> {
  const { data } = await http.get('/admin/file-ops', { params })
  return data
}

export function fileOpsExportUrl(params: { rj?: string; op?: string } = {}): string {
  const q = new URLSearchParams()
  if (params.rj) q.set('rj', params.rj)
  if (params.op) q.set('op', params.op)
  const qs = q.toString()
  return authedUrl(`/api/admin/file-ops/export${qs ? `?${qs}` : ''}`)
}

export async function getAdminSeries(): Promise<AdminSeries[]> {
  const { data } = await http.get('/admin/series')
  return data
}

export async function getAdminCircles(): Promise<AdminCircle[]> {
  const { data } = await http.get('/admin/circles')
  return data
}

export async function getAdminActors(): Promise<AdminActor[]> {
  const { data } = await http.get('/admin/actors')
  return data
}

export async function getAdminTags(filter: AdminTagFilter = 'all'): Promise<AdminTag[]> {
  const { data } = await http.get('/admin/tags', { params: { filter } })
  return data
}

export async function addCustomTag(name: string): Promise<{ ok: boolean; name: string; category: string }> {
  const { data } = await http.post('/admin/tags', { name })
  return data
}

export async function deleteCustomTag(name: string, category: string): Promise<{ ok: boolean }> {
  const { data } = await http.delete('/admin/tags', { params: { name, category } })
  return data
}

/** 通用隐藏 / 取消隐藏（series / circle / actor / tag）。 */
export async function setHidden(
  type: HiddenType,
  value: string,
  extra: string,
  hidden: boolean
): Promise<{ ok: boolean; hidden: boolean }> {
  const { data } = await http.post('/admin/hidden', { type, value, extra, hidden })
  return data
}
