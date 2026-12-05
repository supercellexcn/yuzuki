<template>
  <div class="works-admin">
    <!-- 筛选栏 -->
    <div class="filters" v-contrast>
      <el-input
        v-model="filters.q"
        placeholder="搜索 RJ / 标题"
        clearable
        style="width: 200px"
        @keyup.enter="onFilterChange"
        @clear="onFilterChange"
      />
      <el-select
        v-model="filters.tag"
        placeholder="全部标签"
        filterable
        clearable
        style="width: 180px"
        @change="onFilterChange"
      >
        <el-option v-for="t in tags" :key="t.name + t.category" :value="t.name" :label="t.name" />
      </el-select>
      <el-select
        v-model="filters.missing"
        placeholder="信息缺失"
        multiple
        collapse-tags
        collapse-tags-tooltip
        clearable
        style="width: 200px"
        @change="onFilterChange"
      >
        <el-option v-for="f in MISSING_FIELD_OPTIONS" :key="f" :value="f" :label="MISSING_FIELD_LABELS[f]" />
      </el-select>
      <el-select
        v-model="filters.trans"
        placeholder="简繁翻译"
        clearable
        style="width: 170px"
        @change="onFilterChange"
      >
        <el-option v-for="o in TRANS_OPTIONS" :key="o.value" :value="o.value" :label="o.label" />
      </el-select>
      <el-button :loading="loading" @click="load">刷新</el-button>
      <div class="filter-spacer" />
      <el-button @click="logVisible = true">操作日志</el-button>
    </div>

    <!-- 表格：高度锁定为列表区域可用高度，滚动只发生在表格内部（表头固定、分页常驻可见） -->
    <div ref="tableWrap" class="table-wrap">
      <el-table
        :data="items"
        v-loading="loading"
        :height="tableHeight"
        size="default"
        row-key="id"
        class="table"
        @sort-change="onSortChange"
      >
      <el-table-column label="封面" width="64">
        <template #default="{ row }">
          <img
            v-if="row.cover_url"
            :src="authedUrl(row.cover_url + (coverVersion ? '?v=' + coverVersion : ''))"
            class="cover-thumb"
            :alt="row.rj_code"
            loading="lazy"
            decoding="async"
          />
          <div v-else class="no-cover">{{ row.rj_code }}</div>
        </template>
      </el-table-column>
      <el-table-column label="文件夹" prop="folder_name" sortable="custom" min-width="220" show-overflow-tooltip>
        <template #default="{ row }">{{ folderName(row.folder_path) }}</template>
      </el-table-column>
      <el-table-column label="RJ" prop="rj_code" sortable="custom" width="120" />
      <el-table-column label="简中 RJ" prop="rj_zh_hans" sortable="custom" width="130">
        <template #default="{ row }">{{ row.rj_zh_hans || '—' }}</template>
      </el-table-column>
      <el-table-column label="繁中 RJ" prop="rj_zh_hant" sortable="custom" width="130">
        <template #default="{ row }">{{ row.rj_zh_hant || '—' }}</template>
      </el-table-column>
      <el-table-column label="标题" prop="title" min-width="200" show-overflow-tooltip />
      <el-table-column label="路径" min-width="240" show-overflow-tooltip>
        <template #default="{ row }"><span class="path-cell">{{ row.folder_path }}</span></template>
      </el-table-column>
      <el-table-column label="大小" width="100" align="right">
        <template #default="{ row }">{{ formatSize(row.total_size) }}</template>
      </el-table-column>
      <el-table-column label="标签" min-width="160">
        <template #default="{ row }">
          <el-tag
            v-for="t in row.tags.slice(0, 4)"
            :key="t.name + t.category"
            size="small"
            effect="plain"
            :class="{ 'tag-custom': t.category === CUSTOM_TAG }"
          >
            {{ t.name }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="信息缺失" width="170">
        <template #default="{ row }">
          <el-tag v-if="!row.missing.length" size="small" type="success" effect="plain">完整</el-tag>
          <el-tag
            v-for="f in row.missing"
            :key="f"
            size="small"
            type="danger"
            effect="plain"
            class="missing-tag"
          >
            {{ fieldLabel(f) }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="DL 状态" width="110">
        <template #default="{ row }">
          <el-tooltip :content="dlStatusHint(row.fetch_status)" placement="top">
            <el-tag :type="dlStatusType(row.fetch_status)" size="small" effect="plain">
              {{ dlStatusLabel(row.fetch_status) }}
            </el-tag>
          </el-tooltip>
        </template>
      </el-table-column>
      <el-table-column label="上次扫描" width="110">
        <template #default="{ row }">
          <el-tooltip :content="lastScanHint(row)" placement="top">
            <el-tag :type="lastScanType(row.last_scan_result)" size="small" effect="plain">
              {{ lastScanLabel(row.last_scan_result) }}
            </el-tag>
          </el-tooltip>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="80">
        <template #default="{ row }">
          <el-tag v-if="row.hidden" size="small" type="danger">已隐藏</el-tag>
          <el-tag v-else size="small" type="success">正常</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="400" fixed="right">
        <template #default="{ row }">
          <el-button size="small" type="primary" plain @click="openFs(row)">文件操作</el-button>
          <el-button size="small" @click="openCover(row)">修改封面</el-button>
          <el-button size="small" @click="openTags(row)">标签</el-button>
          <el-button size="small" :loading="syncingRj === row.rj_code" @click="syncWork(row)">同步</el-button>
          <el-button size="small" :type="row.hidden ? 'success' : 'warning'" @click="toggleHidden(row)">
            {{ row.hidden ? '展示' : '隐藏' }}
          </el-button>
        </template>
      </el-table-column>
      </el-table>
    </div>

    <!-- 分页：默认每页 20 条 -->
    <div class="pager" v-contrast>
      <el-pagination
        layout="total, prev, pager, next, sizes"
        :total="total"
        :page-size="pageSize"
        :current-page="page"
        :page-sizes="[10, 20, 40, 100]"
        @current-change="onPageChange"
        @size-change="onSizeChange"
      />
    </div>

    <CoverDialog v-model="coverVisible" :rj="coverRj" @changed="onDialogChanged" />
    <TagEditDialog v-model="tagVisible" :work="tagWork" @changed="onDialogChanged" />
    <FileOpsDialog v-model="fsVisible" :rj="fsRj" @changed="onDialogChanged" />
    <FileOpsLogDialog v-model="logVisible" />
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, onMounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  getAdminWorks,
  getAdminTags,
  setWorkHidden,
  syncAdminWork,
  authedUrl,
} from '../../api'
import { CUSTOM_TAG, DL_STATUS_LABELS, MISSING_FIELD_LABELS, MISSING_FIELD_OPTIONS } from '../../api/types'
import type { AdminWork, AdminTag, DlFetchStatus, MissingField } from '../../api/types'
import { useLibraryStore } from '../../stores/library'
import { useAdminPageSize } from '../../composables/useAdminPageSize'
import { useFillHeight } from '../../composables/useFillHeight'
import CoverDialog from './CoverDialog.vue'
import TagEditDialog from './TagEditDialog.vue'
import FileOpsDialog from './FileOpsDialog.vue'
import FileOpsLogDialog from './FileOpsLogDialog.vue'

const lib = useLibraryStore()
const { pageSize, setPageSize, ensureLoaded } = useAdminPageSize('works')
// 列表区域定高：表格自身滚动，表头与底部分页始终可见
const tableWrap = ref<HTMLElement | null>(null)
const tableHeight = useFillHeight(tableWrap)

const items = ref<AdminWork[]>([])
const total = ref(0)
const page = ref(1)
const loading = ref(false)
const coverVersion = ref(0)

const filters = reactive({ q: '', tag: '', missing: [] as MissingField[], trans: '' })
const tags = ref<AdminTag[]>([])

/** 简繁翻译筛选：默认不选 = 不筛选 */
const TRANS_OPTIONS = [
  { value: 'hans', label: '有简中翻译' },
  { value: 'hant', label: '有繁中翻译' },
  { value: 'any', label: '简中或繁中（有任一）' },
  { value: 'both', label: '简中 + 繁中都有' },
]

const coverVisible = ref(false)
const coverRj = ref('')
const tagVisible = ref(false)
const tagWork = ref<AdminWork | null>(null)
const syncingRj = ref('')
const fsVisible = ref(false)
const fsRj = ref('')
const logVisible = ref(false)
/** 表头排序：folder / rj / rj_hans / rj_hant；空表示默认「最近入库优先」 */
const SORT_KEYS: Record<string, string> = {
  folder_name: 'folder',
  rj_code: 'rj',
  rj_zh_hans: 'rj_hans',
  rj_zh_hant: 'rj_hant',
}
const sortKey = ref('')
const sortOrder = ref<'asc' | 'desc' | ''>('')

/** 文件夹名：取 folder_path 的最后一段（兼容 / 与 \ 两种分隔符）。 */
function folderName(p: string): string {
  if (!p) return '—'
  const parts = p.split(/[\\/]/).filter(Boolean)
  return parts.length ? parts[parts.length - 1] : p
}

/** 文件总大小（字节）→ 人类可读。 */
function formatSize(v: number | undefined): string {
  const n = Number(v || 0)
  if (!n) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let x = n
  let i = 0
  while (x >= 1024 && i < units.length - 1) {
    x /= 1024
    i += 1
  }
  return `${x >= 100 || i === 0 ? Math.round(x) : x.toFixed(1)} ${units[i]}`
}

function fieldLabel(f: MissingField): string {
  return MISSING_FIELD_LABELS[f]
}

/**
 * DL 状态：说明这部作品在 DLsite 侧是什么情况，也就是「该去哪找信息」。
 * 地区禁售的作品，字段可能是兜底站点补的，换到可用线路后扫描会自动重抓纠正。
 */
function dlStatusLabel(s: DlFetchStatus | undefined): string {
  return DL_STATUS_LABELS[s || ''] || '未记录'
}

function dlStatusType(s: DlFetchStatus | undefined): 'success' | 'warning' | 'info' | 'danger' {
  if (s === 'ok') return 'success'
  if (s === 'region_blocked') return 'warning'
  if (s === 'error') return 'danger'
  return 'info'
}

function dlStatusHint(s: DlFetchStatus | undefined): string {
  switch (s) {
    case 'ok':
      return 'DLsite 正常返回作品页，信息来自 DLsite'
    case 'region_blocked':
      return 'DLsite 判定当前线路所在区域不卖这部作品：换到可用线路后重新扫描会自动补齐，不写兜底数据'
    case 'not_found':
      return 'DLsite 上没有这部作品（不存在或已下架）：信息来自 DLsite 接口 / 兜底站点，不再重复抓取'
    case 'error':
      return '上次抓取时网络异常，下次扫描会重试'
    default:
      return '尚未记录（升级前的老数据，下次扫描时写入）'
  }
}

/** 上次扫描的处置结果：跳过 = 一个请求都没发；已处理 = 真的抓了。 */
function lastScanLabel(s: string | undefined): string {
  return s || '未扫描'
}

function lastScanType(s: string | undefined): 'success' | 'warning' | 'info' | 'danger' {
  if (s === '已处理') return 'success'
  if (s === '禁售') return 'warning'
  if (s === '下架') return 'info'
  if (s === '失败') return 'danger'
  return 'info' // 跳过 / 未扫描
}

function lastScanHint(row: AdminWork): string {
  const when = row.last_scan_at ? new Date(row.last_scan_at).toLocaleString() : ''
  switch (row.last_scan_result) {
    case '跳过':
      return `信息已完整，上次扫描未请求任何接口${when ? `（${when}）` : ''}`
    case '已处理':
      return `上次扫描实际请求了 DLsite 并写库${when ? `（${when}）` : ''}`
    case '禁售':
      return `上次扫描时当前线路所在区域不卖，已跳过不写兜底${when ? `（${when}）` : ''}`
    case '下架':
      return `上次扫描确认 DLsite 无此作品，走兜底站点${when ? `（${when}）` : ''}`
    case '失败':
      return `上次扫描抓取失败，下次会重试${when ? `（${when}）` : ''}`
    default:
      return '还没被任何一轮扫描处理过'
  }
}

async function loadOptions() {
  try {
    tags.value = await getAdminTags()
  } catch {
    /* 忽略 */
  }
}

async function load() {
  loading.value = true
  try {
    const res = await getAdminWorks({
      q: filters.q || undefined,
      tag: filters.tag || undefined,
      missing: filters.missing.length ? filters.missing.join(',') : undefined,
      trans: filters.trans || undefined,
      sort: sortKey.value || undefined,
      order: sortOrder.value || undefined,
      page: page.value,
      pageSize: pageSize.value,
    })
    items.value = res.items
    total.value = res.total
  } catch (e) {
    ElMessage.error('加载作品失败: ' + (e as Error).message)
  } finally {
    loading.value = false
  }
}

function onFilterChange() {
  page.value = 1
  void load()
}
/** 表头排序：升序 = 上方三角主题色，降序 = 下方三角主题色（Element Plus 原生菱形箭头） */
function onSortChange({ prop, order }: { prop: string; order: 'ascending' | 'descending' | null }) {
  if (!order) {
    sortKey.value = ''
    sortOrder.value = ''
  } else {
    sortKey.value = SORT_KEYS[prop] || ''
    sortOrder.value = order === 'ascending' ? 'asc' : 'desc'
  }
  page.value = 1
  void load()
}
function onPageChange(p: number) {
  page.value = p
  void load()
}
function onSizeChange(s: number) {
  setPageSize(s)
  page.value = 1
  void load()
}

function openCover(row: AdminWork) {
  coverRj.value = row.rj_code
  coverVisible.value = true
}
function openTags(row: AdminWork) {
  tagWork.value = row
  tagVisible.value = true
}
function openFs(row: AdminWork) {
  fsRj.value = row.rj_code
  fsVisible.value = true
}

async function toggleHidden(row: AdminWork) {
  const next = !row.hidden
  try {
    await setWorkHidden(row.rj_code, next)
    row.hidden = next
    ElMessage.success(next ? `已隐藏 ${row.rj_code}` : `已展示 ${row.rj_code}`)
    invalidateLibrary()
  } catch (e) {
    ElMessage.error('操作失败: ' + (e as Error).message)
  }
}

/** 重新同步单个作品：DLsite 优先、缺失时 HVDB 补；封面 DLsite 有就用 DLsite，否则用 HVDB。 */
async function syncWork(row: AdminWork) {
  try {
    await ElMessageBox.confirm(
      `将重新从 DLsite / HVDB 抓取「${row.rj_code}」的元数据与封面并覆盖当前信息，是否继续？`,
      '同步元信息',
      { type: 'warning', confirmButtonText: '同步', cancelButtonText: '取消' }
    )
  } catch {
    return // 用户取消
  }
  syncingRj.value = row.rj_code
  try {
    await syncAdminWork(row.rj_code)
    ElMessage.success(`已同步 ${row.rj_code}`)
    onDialogChanged()
  } catch (e) {
    ElMessage.error('同步失败: ' + (e as Error).message)
  } finally {
    syncingRj.value = ''
  }
}

/** 封面 / 标签变更后刷新当前页，并让媒体库下次进入重新拉取。 */
function onDialogChanged() {
  coverVersion.value = Date.now()
  invalidateLibrary()
  void load()
}

function invalidateLibrary() {
  lib.resetLibraryData()
}

onMounted(async () => {
  await ensureLoaded()
  void loadOptions()
  void load()
})
</script>

<style scoped>
.works-admin {
  display: flex;
  flex-direction: column;
  gap: 14px;
  flex: 1;
  min-height: 0;
}
.table-wrap {
  flex: 1;
  min-height: 0;
}
.filters {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.filter-spacer {
  flex: 1;
}
.table {
  width: 100%;
}
.cover-thumb {
  width: 48px;
  height: 48px;
  object-fit: cover;
  border-radius: 6px;
  background: #0d0f12;
  display: block;
}
.no-cover {
  width: 48px;
  height: 48px;
  border-radius: 6px;
  background: #0d0f12;
  color: var(--muted);
  font-size: 9px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.pager {
  display: flex;
  justify-content: flex-end;
}
.path-cell {
  font-size: 12px;
  /* 用面板前景色的弱化版：壁纸偏亮时 --muted 这种固定灰会糊在浅底上 */
  color: var(--panel-muted);
}
/*
 * 表头排序箭头：两个三角形拼成菱形，升序点亮上方、降序点亮下方。
 * 未选中那一半用 38% 白，深色表头上才看得出「这是个可点的菱形」。
 */
.table :deep(.sort-caret.ascending) {
  border-bottom-color: rgba(255, 255, 255, 0.38);
}
.table :deep(.sort-caret.descending) {
  border-top-color: rgba(255, 255, 255, 0.38);
}
.table :deep(.ascending .sort-caret.ascending) {
  border-bottom-color: var(--accent);
}
.table :deep(.descending .sort-caret.descending) {
  border-top-color: var(--accent);
}
.missing-tag {
  margin: 0 4px 4px 0;
}
</style>
