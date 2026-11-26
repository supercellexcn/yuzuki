<template>
  <el-dialog
    :model-value="modelValue"
    title="操作日志"
    width="1040px"
    append-to-body
    @update:model-value="(v: boolean) => emit('update:modelValue', v)"
    @open="onOpen"
  >
    <div class="bar">
      <el-input
        v-model="filterRj"
        placeholder="按 RJ 号筛选"
        clearable
        style="width: 200px"
        @keyup.enter="reload"
        @clear="reload"
      />
      <el-select v-model="filterOp" placeholder="全部操作" clearable style="width: 140px" @change="reload">
        <el-option v-for="(label, key) in FILE_OP_LABELS" :key="key" :value="key" :label="label" />
      </el-select>
      <el-button :loading="loading" @click="reload">刷新</el-button>
      <div class="spacer" />
      <span class="hint">作品管理下的文件夹改名 / 移动 / 复制 / 下载记录，共 {{ total }} 条</span>
      <el-button type="primary" plain :disabled="!total" @click="exportCsv">导出 CSV</el-button>
    </div>

    <el-table :data="items" v-loading="loading" size="small" height="480" empty-text="还没有操作记录">
      <el-table-column label="时间" width="158">
        <template #default="{ row }">{{ formatTime(row.created_at) }}</template>
      </el-table-column>
      <el-table-column label="RJ" width="112" prop="rj_code" />
      <el-table-column label="文件夹" min-width="180" show-overflow-tooltip>
        <template #default="{ row }">{{ folderName(row.folder_path) || '—' }}</template>
      </el-table-column>
      <el-table-column label="操作" width="68">
        <template #default="{ row }">{{ FILE_OP_LABELS[row.op] || row.op }}</template>
      </el-table-column>
      <el-table-column label="源" min-width="170" show-overflow-tooltip>
        <template #default="{ row }">{{ row.src_rel || '（作品根目录）' }}</template>
      </el-table-column>
      <el-table-column label="目标" min-width="170" show-overflow-tooltip>
        <template #default="{ row }">{{ row.dst_rel || '—' }}</template>
      </el-table-column>
      <el-table-column label="大小" width="96" align="right">
        <template #default="{ row }">{{ row.size ? formatSize(row.size) : '—' }}</template>
      </el-table-column>
      <el-table-column label="结果" width="72">
        <template #default="{ row }">
          <el-tag :type="row.ok ? 'success' : 'danger'" size="small" effect="plain">
            {{ row.ok ? '成功' : '失败' }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="说明" min-width="140" prop="message" show-overflow-tooltip />
    </el-table>

    <div class="pager">
      <el-pagination
        layout="total, prev, pager, next, sizes"
        :total="total"
        :page-size="pageSize"
        :current-page="page"
        :page-sizes="[20, 50, 100, 200]"
        @current-change="onPageChange"
        @size-change="onSizeChange"
      />
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { ElMessage } from 'element-plus'
import { fileOpsExportUrl, getFileOps } from '../../api'
import { FILE_OP_LABELS } from '../../api/types'
import type { FileOpLog } from '../../api/types'

defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{ (e: 'update:modelValue', v: boolean): void }>()

const items = ref<FileOpLog[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(50)
const loading = ref(false)
const filterRj = ref('')
const filterOp = ref('')

function formatTime(v: string): string {
  if (!v) return '—'
  const d = new Date(v.includes('T') || v.includes('Z') ? v : v.replace(' ', 'T') + 'Z')
  if (Number.isNaN(d.getTime())) return v
  return d.toLocaleString()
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

function folderName(p: string): string {
  if (!p) return ''
  const parts = p.split(/[\\/]/).filter(Boolean)
  return parts.length ? parts[parts.length - 1] : p
}

async function load() {
  loading.value = true
  try {
    const res = await getFileOps({
      rj: filterRj.value.trim() || undefined,
      op: filterOp.value || undefined,
      page: page.value,
      pageSize: pageSize.value,
    })
    items.value = res.items
    total.value = res.total
  } catch (e) {
    ElMessage.error('加载操作日志失败：' + (e as Error).message)
  } finally {
    loading.value = false
  }
}

function reload() {
  page.value = 1
  void load()
}

function onPageChange(p: number) {
  page.value = p
  void load()
}

function onSizeChange(s: number) {
  pageSize.value = s
  page.value = 1
  void load()
}

function onOpen() {
  filterRj.value = ''
  filterOp.value = ''
  page.value = 1
  void load()
}

function exportCsv() {
  const a = document.createElement('a')
  a.href = fileOpsExportUrl({ rj: filterRj.value.trim() || undefined, op: filterOp.value || undefined })
  a.download = ''
  document.body.appendChild(a)
  a.click()
  a.remove()
}
</script>

<style scoped>
.bar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
  flex-wrap: wrap;
}
.spacer {
  flex: 1;
}
.hint {
  font-size: 12px;
  color: var(--panel-muted);
}
.pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 10px;
}
</style>
