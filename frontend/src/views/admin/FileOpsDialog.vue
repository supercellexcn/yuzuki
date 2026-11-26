<template>
  <el-dialog
    :model-value="modelValue"
    :title="`文件操作 · ${rj}`"
    width="900px"
    append-to-body
    :close-on-click-modal="false"
    :close-on-press-escape="false"
    @update:model-value="(v: boolean) => emit('update:modelValue', v)"
    @open="onOpen"
    @closed="onClosed"
  >
    <div class="fs-head">
      <el-breadcrumb separator="/" class="crumbs">
        <el-breadcrumb-item>
          <a class="crumb" @click.prevent="go('')">{{ rootName || '作品文件夹' }}</a>
        </el-breadcrumb-item>
        <el-breadcrumb-item v-for="(seg, i) in segments" :key="i">
          <a class="crumb" @click.prevent="go(segmentRel(i))">{{ seg }}</a>
        </el-breadcrumb-item>
      </el-breadcrumb>
      <div class="head-actions">
        <el-button size="small" :disabled="!rel" @click="goUp">上一级</el-button>
        <el-button size="small" :loading="loading" @click="reload">刷新</el-button>
        <el-button size="small" @click="renameCurrent">重命名当前文件夹</el-button>
      </div>
    </div>

    <el-tabs v-model="tab">
      <el-tab-pane label="文件" name="files">
        <el-table
          :data="entries"
          v-loading="loading"
          size="small"
          height="420"
          row-key="rel"
          empty-text="空文件夹"
        >
          <el-table-column label="名称" min-width="330">
            <template #default="{ row }">
              <span
                class="entry-name"
                :class="{ dir: row.type === 'dir' }"
                @click="row.type === 'dir' ? go(row.rel) : undefined"
              >
                <span class="entry-icon">{{ row.type === 'dir' ? '📁' : '📄' }}</span>
                <span class="entry-text">{{ row.name }}</span>
              </span>
            </template>
          </el-table-column>
          <el-table-column label="大小" width="110" align="right">
            <template #default="{ row }">{{ row.type === 'dir' ? '—' : formatSize(row.size) }}</template>
          </el-table-column>
          <el-table-column label="修改时间" width="170">
            <template #default="{ row }">{{ formatTime(row.mtime) }}</template>
          </el-table-column>
          <el-table-column label="操作" width="248" fixed="right">
            <template #default="{ row }">
              <el-button size="small" @click="renameEntry(row)">改名</el-button>
              <el-button size="small" @click="openPicker(row, 'move')">移动</el-button>
              <el-button size="small" @click="openPicker(row, 'copy')">复制</el-button>
              <el-button
                v-if="row.type === 'file'"
                size="small"
                type="primary"
                plain
                @click="download(row)"
              >
                下载
              </el-button>
            </template>
          </el-table-column>
        </el-table>
        <div class="tip">根目录即作品文件夹（RJxxxxx-声优），可以整级改名；移动 / 复制只在作品文件夹内进行。</div>
      </el-tab-pane>

      <el-tab-pane :label="logs.length ? `操作日志（${logs.length}）` : '操作日志'" name="logs">
        <div class="logs-bar">
          <span class="tip">记录本作品文件夹内的改名 / 移动 / 复制 / 下载</span>
          <div class="logs-actions">
            <el-button size="small" :loading="logsLoading" @click="loadLogs">刷新</el-button>
            <el-button size="small" type="primary" plain :disabled="!logs.length" @click="exportLogs">
              导出 CSV
            </el-button>
          </div>
        </div>
        <el-table :data="logs" v-loading="logsLoading" size="small" height="420" empty-text="还没有操作记录">
          <el-table-column label="时间" width="160">
            <template #default="{ row }">{{ formatTime(row.created_at) }}</template>
          </el-table-column>
          <el-table-column label="操作" width="70">
            <template #default="{ row }">{{ FILE_OP_LABELS[row.op] || row.op }}</template>
          </el-table-column>
          <el-table-column label="源" min-width="180" show-overflow-tooltip>
            <template #default="{ row }">{{ row.src_rel || '（作品根目录）' }}</template>
          </el-table-column>
          <el-table-column label="目标" min-width="180" show-overflow-tooltip>
            <template #default="{ row }">{{ row.dst_rel || '—' }}</template>
          </el-table-column>
          <el-table-column label="大小" width="100" align="right">
            <template #default="{ row }">{{ row.size ? formatSize(row.size) : '—' }}</template>
          </el-table-column>
          <el-table-column label="结果" width="76">
            <template #default="{ row }">
              <el-tag :type="row.ok ? 'success' : 'danger'" size="small" effect="plain">
                {{ row.ok ? '成功' : '失败' }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="说明" min-width="150" prop="message" show-overflow-tooltip />
        </el-table>
      </el-tab-pane>
    </el-tabs>

    <!-- 移动 / 复制的目标文件夹选择 -->
    <el-dialog
      v-model="pickerVisible"
      :title="pickerMode === 'move' ? '移动到…' : '复制到…'"
      width="520px"
      append-to-body
      :close-on-click-modal="false"
    >
      <div class="picker-src">选中：{{ pickerEntry?.rel }}</div>
      <el-tree
        :data="treeData"
        node-key="rel"
        :props="{ label: 'name', children: 'children' }"
        highlight-current
        default-expand-all
        empty-text="没有可选的文件夹"
        @node-click="onTreeClick"
      >
        <template #default="{ data }">
          <span class="tree-node">📁 {{ data.name }}</span>
        </template>
      </el-tree>
      <template #footer>
        <div class="picker-footer">
          <span class="picker-target">目标：{{ pickerTarget || '（未选择）' }}</span>
          <div>
            <el-button @click="pickerVisible = false">取消</el-button>
            <el-button type="primary" :disabled="pickerTarget === null" :loading="acting" @click="confirmPicker">
              确定{{ pickerMode === 'move' ? '移动' : '复制' }}
            </el-button>
          </div>
        </div>
      </template>
    </el-dialog>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { fsCopy, fsDirTree, fsDownloadUrl, fsList, fsLogs, fsLogsExportUrl, fsMove, fsRename } from '../../api'
import { FILE_OP_LABELS } from '../../api/types'
import type { FileOpLog, FsDirNode, FsEntry } from '../../api/types'

const props = defineProps<{ modelValue: boolean; rj: string }>()
const emit = defineEmits<{
  (e: 'update:modelValue', v: boolean): void
  (e: 'changed'): void
}>()

const rel = ref('')
const rootName = ref('')
const entries = ref<FsEntry[]>([])
const loading = ref(false)
const tab = ref<'files' | 'logs'>('files')
const logs = ref<FileOpLog[]>([])
const logsLoading = ref(false)

const segments = computed(() => (rel.value ? rel.value.split('/') : []))

const pickerVisible = ref(false)
const pickerMode = ref<'move' | 'copy'>('move')
const pickerEntry = ref<FsEntry | null>(null)
const pickerTarget = ref<string | null>(null)
const treeData = ref<Array<{ name: string; rel: string; children: FsDirNode[] }>>([])
const acting = ref(false)

function segmentRel(i: number): string {
  return segments.value.slice(0, i + 1).join('/')
}

function formatSize(v: number): string {
  if (!v) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let n = v
  let i = 0
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024
    i += 1
  }
  return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`
}

function formatTime(v: string): string {
  if (!v) return '—'
  const d = new Date(v.includes('T') || v.includes('Z') ? v : v.replace(' ', 'T') + 'Z')
  if (Number.isNaN(d.getTime())) return v
  return d.toLocaleString()
}

async function list(path: string) {
  loading.value = true
  try {
    const res = await fsList(props.rj, path)
    rel.value = res.path
    rootName.value = res.root_name
    entries.value = res.entries
  } catch (e) {
    ElMessage.error('读取目录失败：' + (e as Error).message)
  } finally {
    loading.value = false
  }
}

function go(path: string) {
  void list(path)
}

function goUp() {
  const parts = rel.value.split('/')
  parts.pop()
  void list(parts.join('/'))
}

function reload() {
  void list(rel.value)
}

async function loadLogs() {
  logsLoading.value = true
  try {
    logs.value = await fsLogs(props.rj, 200)
  } catch (e) {
    ElMessage.error('读取操作日志失败：' + (e as Error).message)
  } finally {
    logsLoading.value = false
  }
}

function onOpen() {
  rel.value = ''
  entries.value = []
  logs.value = []
  tab.value = 'files'
  void list('')
  void loadLogs()
}

function onClosed() {
  pickerVisible.value = false
  treeData.value = []
}

async function promptRename(title: string, current: string): Promise<string | null> {
  try {
    const { value } = await ElMessageBox.prompt(title, '重命名', {
      inputValue: current,
      confirmButtonText: '确定',
      cancelButtonText: '取消',
      inputValidator: (v: string) => {
        const name = String(v || '').trim()
        if (!name) return '名称不能为空'
        if (name === '.' || name === '..') return '名称非法'
        if (/[\\/:*?"<>|]/.test(name)) return '名称不能包含 \\ / : * ? " < > | 等字符'
        if (name === current) return '名称没有变化'
        return true
      },
    })
    return String(value || '').trim()
  } catch {
    return null
  }
}

async function renameCurrent() {
  const current = rel.value ? segments.value[segments.value.length - 1] : rootName.value
  const name = await promptRename(
    rel.value ? `重命名文件夹「${current}」` : `重命名作品文件夹「${current}」`,
    current
  )
  if (!name) return
  if (!rel.value) {
    try {
      await ElMessageBox.confirm(
        '这是作品文件夹本身。改名后媒体库路径会同步更新，但 RJ 号（识别作品用）不会改动；若新名字里没有 RJ 号，下次扫描可能识别不到该作品。继续？',
        '重命名作品文件夹',
        { type: 'warning', confirmButtonText: '继续改名', cancelButtonText: '取消' }
      )
    } catch {
      return
    }
  }
  try {
    const res = await fsRename(props.rj, rel.value, name)
    ElMessage.success('已改名')
    if (!rel.value) rootName.value = name
    else if (res.path) rel.value = res.path
    void list(rel.value)
    void loadLogs()
    emit('changed')
  } catch (e) {
    ElMessage.error('改名失败：' + (e as Error).message)
  }
}

async function renameEntry(row: FsEntry) {
  const name = await promptRename(`重命名「${row.name}」`, row.name)
  if (!name) return
  try {
    await fsRename(props.rj, row.rel, name)
    ElMessage.success('已改名')
    void list(rel.value)
    void loadLogs()
    emit('changed')
  } catch (e) {
    ElMessage.error('改名失败：' + (e as Error).message)
  }
}

async function openPicker(row: FsEntry, mode: 'move' | 'copy') {
  pickerMode.value = mode
  pickerEntry.value = row
  pickerTarget.value = rel.value
  pickerVisible.value = true
  try {
    const tree = await fsDirTree(props.rj)
    treeData.value = [{ name: `${tree.root_name}（作品根目录）`, rel: '', children: tree.children }]
  } catch (e) {
    treeData.value = []
    ElMessage.error('读取目录树失败：' + (e as Error).message)
  }
}

function onTreeClick(data: { rel: string }) {
  pickerTarget.value = data.rel
}

async function confirmPicker() {
  const entry = pickerEntry.value
  const target = pickerTarget.value
  if (!entry || target === null) return
  acting.value = true
  try {
    if (pickerMode.value === 'move') await fsMove(props.rj, entry.rel, target)
    else await fsCopy(props.rj, entry.rel, target)
    ElMessage.success(pickerMode.value === 'move' ? '已移动' : '已复制')
    pickerVisible.value = false
    void list(rel.value)
    void loadLogs()
    emit('changed')
  } catch (e) {
    ElMessage.error((pickerMode.value === 'move' ? '移动失败：' : '复制失败：') + (e as Error).message)
  } finally {
    acting.value = false
  }
}

function download(row: FsEntry) {
  const url = fsDownloadUrl(props.rj, row.rel)
  const a = document.createElement('a')
  a.href = url
  a.download = row.name
  document.body.appendChild(a)
  a.click()
  a.remove()
  // 下载也会写日志，稍后刷新（给后端一点落库时间）
  window.setTimeout(() => void loadLogs(), 800)
}

function exportLogs() {
  const a = document.createElement('a')
  a.href = fsLogsExportUrl(props.rj)
  a.download = ''
  document.body.appendChild(a)
  a.click()
  a.remove()
}
</script>

<style scoped>
.fs-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
  flex-wrap: wrap;
}
.crumbs {
  min-width: 0;
}
.crumb {
  cursor: pointer;
  color: var(--accent);
}
.head-actions {
  display: flex;
  gap: 6px;
}
.entry-name {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.entry-name.dir {
  cursor: pointer;
}
.entry-name.dir:hover .entry-text {
  color: var(--accent);
}
.entry-icon {
  font-size: 13px;
  opacity: 0.9;
}
.entry-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tip {
  margin-top: 8px;
  font-size: 12px;
  color: var(--muted);
}
.logs-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
  flex-wrap: wrap;
}
.logs-bar .tip {
  margin-top: 0;
}
.logs-actions {
  display: flex;
  gap: 6px;
}
.picker-src {
  font-size: 12px;
  color: var(--muted);
  margin-bottom: 8px;
  word-break: break-all;
}
.tree-node {
  font-size: 13px;
}
.picker-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.picker-target {
  font-size: 12px;
  color: var(--muted);
  word-break: break-all;
  text-align: left;
}
</style>
