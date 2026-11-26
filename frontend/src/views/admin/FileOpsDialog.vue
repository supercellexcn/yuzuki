<template>
  <el-dialog
    :model-value="modelValue"
    :title="`文件操作 · ${rj}`"
    width="1000px"
    append-to-body
    :close-on-click-modal="false"
    :close-on-press-escape="false"
    @update:model-value="(v: boolean) => emit('update:modelValue', v)"
    @open="onOpen"
    @closed="onClosed"
  >
    <div class="bar">
      <div class="bar-left">
        <el-button size="small" @click="expandAll">展开全部</el-button>
        <el-button size="small" @click="collapseAll">折叠全部</el-button>
        <el-button size="small" :loading="loading" @click="reload">刷新</el-button>
      </div>
      <div class="bar-right">
        <span class="hint">拖动文件 / 文件夹到文件夹上即可移动（悬停会自动展开）</span>
        <el-button size="small" type="primary" plain :disabled="!selected.size" @click="downloadSelected">
          下载选中{{ selected.size ? `（${selected.size}）` : '' }}
        </el-button>
        <el-button size="small" :loading="packing" @click="downloadAll">下载整包</el-button>
      </div>
    </div>

    <div class="tree-head">
      <span class="col-name">名称</span>
      <span class="col-size">大小</span>
      <span class="col-time">修改时间</span>
      <span class="col-act">操作</span>
      <span class="col-check">下载</span>
    </div>

    <div class="tree" v-loading="loading">
      <div
        v-for="row in rows"
        :key="row.node.rel || 'root'"
        class="fs-row"
        :class="{
          'is-root': row.node.rel === '',
          'drop-target': dropRel !== null && dropRel === row.node.rel,
          'is-dragging': dragRel !== null && dragRel === row.node.rel,
        }"
        :draggable="row.node.rel !== ''"
        @dragstart="onDragStart(row.node, $event)"
        @dragend="onDragEnd"
        @dragover="onDragOver(row.node, $event)"
        @dragleave="onDragLeave(row.node)"
        @drop="onDrop(row.node, $event)"
      >
        <span class="col-name">
          <span class="gutter">
            <span v-for="(has, i) in row.guides" :key="i" class="g" :class="{ line: has }"></span>
            <span v-if="row.depth > 0" class="g elbow" :class="{ last: row.isLast }"></span>
          </span>
          <span
            class="toggle"
            :class="{ empty: row.node.type !== 'dir' || !row.node.children.length }"
            @click="toggle(row.node)"
          >
            {{ row.node.type === 'dir' && row.node.children.length ? (expanded.has(row.node.rel) ? '▾' : '▸') : '' }}
          </span>
          <SidebarIcon :name="nodeIconName(row.node)" class="node-icon" :class="`ic-${nodeIconName(row.node)}`" />
          <span class="node-name" :title="row.node.name" @click="toggle(row.node)">{{ row.node.name }}</span>
        </span>
        <span class="col-size">{{ row.node.type === 'dir' ? '—' : formatSize(row.node.size || 0) }}</span>
        <span class="col-time">{{ row.node.type === 'dir' ? '—' : formatTime(row.node.mtime || '') }}</span>
        <span class="col-act">
          <el-button link size="small" @click="renameNode(row.node)">改名</el-button>
          <template v-if="row.node.rel !== ''">
            <el-button link size="small" @click="openPicker(row.node, 'move')">移动</el-button>
            <el-button link size="small" @click="openPicker(row.node, 'copy')">复制</el-button>
          </template>
          <el-button v-if="row.node.rel !== ''" link size="small" @click="downloadNode(row.node)">
            下载
          </el-button>
        </span>
        <span class="col-check">
          <el-checkbox
            v-if="row.node.type === 'file'"
            :model-value="selected.has(row.node.rel)"
            @change="(v: boolean) => toggleSelect(row.node, v)"
          />
        </span>
      </div>
      <div v-if="!loading && rows.length <= 1" class="empty">作品文件夹是空的</div>
    </div>

    <div class="tip">
      根目录即作品文件夹（RJxxxxx-声优），可以整级改名；移动 / 复制只在本作品文件夹内。文件夹与多选下载会打包成 zip（浏览器无法直接下载文件夹）。
    </div>

    <!--
      移动 / 复制的目标选择：用同一对话框内的浮层，不再套第二层 el-dialog。
      嵌套对话框会在深色玻璃上再叠一层半透明面板 + 一层遮罩，两层玻璃叠出来的
      灰底把文字压到几乎看不清；这里改成独立浮层，底色固定不透明，文字统一用
      面板前景色，对比度可控。
    -->
    <div v-if="pickerVisible" class="picker-overlay" @click.self="pickerVisible = false">
      <div class="picker-panel">
        <div class="picker-head">
          <span class="picker-title">{{ pickerMode === 'move' ? '移动到…' : '复制到…' }}</span>
          <button class="picker-close" type="button" aria-label="关闭" @click="pickerVisible = false">✕</button>
        </div>
        <div class="picker-src">选中：<span>{{ pickerEntry?.rel }}</span></div>
        <div class="picker-tree">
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
              <span class="tree-node">
                <SidebarIcon name="folder" class="picker-folder" />{{ data.name }}
              </span>
            </template>
          </el-tree>
        </div>
        <div class="picker-foot">
          <span class="picker-target">
            目标：{{ pickerTarget === null ? '（未选择）' : pickerTarget || '作品根目录' }}
          </span>
          <div class="picker-actions">
            <el-button size="small" @click="pickerVisible = false">取消</el-button>
            <el-button
              size="small"
              type="primary"
              :disabled="pickerTarget === null"
              :loading="acting"
              @click="confirmPicker"
            >
              确定{{ pickerMode === 'move' ? '移动' : '复制' }}
            </el-button>
          </div>
        </div>
      </div>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { fsCopy, fsDirTree, fsDownloadUrl, fsFullTree, fsMove, fsRename, fsZipUrl } from '../../api'
import type { FsDirNode, FsNode } from '../../api/types'
import SidebarIcon from '../../components/SidebarIcon.vue'

const props = defineProps<{ modelValue: boolean; rj: string }>()
const emit = defineEmits<{
  (e: 'update:modelValue', v: boolean): void
  (e: 'changed'): void
}>()

interface Row {
  node: FsNode
  depth: number
  guides: boolean[]
  isLast: boolean
}

const tree = ref<FsNode[]>([])
const rootName = ref('')
const loading = ref(false)
const packing = ref(false)
const expanded = ref<Set<string>>(new Set(['']))
const selected = ref<Set<string>>(new Set())

const dragRel = ref<string | null>(null)
const dropRel = ref<string | null>(null)
let hoverTimer: number | undefined

const pickerVisible = ref(false)
const pickerMode = ref<'move' | 'copy'>('move')
const pickerEntry = ref<FsNode | null>(null)
const pickerTarget = ref<string | null>(null)
const treeData = ref<Array<{ name: string; rel: string; children: FsDirNode[] }>>([])
const acting = ref(false)

const rootNode = computed<FsNode>(() => ({
  name: rootName.value || '作品文件夹',
  rel: '',
  type: 'dir',
  children: tree.value,
}))

/** 把树按当前展开状态摊平成带「连接线」信息的行 */
const rows = computed<Row[]>(() => {
  const out: Row[] = []
  const walk = (nodes: FsNode[], depth: number, guides: boolean[]) => {
    nodes.forEach((n, i) => {
      const isLast = i === nodes.length - 1
      out.push({ node: n, depth, guides, isLast })
      if (n.type === 'dir' && expanded.value.has(n.rel) && n.children.length) {
        walk(n.children, depth + 1, [...guides, !isLast])
      }
    })
  }
  walk([rootNode.value], 0, [])
  return out
})

function collectDirs(nodes: FsNode[], into: Set<string>) {
  for (const n of nodes) {
    if (n.type === 'dir') {
      into.add(n.rel)
      collectDirs(n.children, into)
    }
  }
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
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return v
  return d.toLocaleString()
}

/** 文件类型 → 线性图标名（复用作品详情 / 侧边栏那套侧边栏图标包） */
const TYPE_ICONS: Array<[string, string[]]> = [
  ['music', ['mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'opus', 'wma', 'aif', 'aiff', 'ape', 'dsf', 'dff', 'alac']],
  ['image', ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif', 'tif', 'tiff', 'svg', 'ico', 'heic']],
  ['video', ['mp4', 'mkv', 'avi', 'mov', 'webm', 'wmv', 'flv', 'm4v', 'ts']],
  ['text', ['txt', 'md', 'json', 'xml', 'html', 'htm', 'csv', 'log', 'srt', 'lrc', 'vtt', 'ass', 'ssa', 'ini', 'yml', 'yaml', 'pdf']],
  ['archive', ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz']],
]

function nodeIconName(node: FsNode): string {
  if (node.type === 'dir') return 'folder'
  const ext = (node.ext || node.name.split('.').pop() || '').toLowerCase()
  for (const [icon, exts] of TYPE_ICONS) {
    if (exts.includes(ext)) return icon
  }
  return 'file'
}

async function loadTree(opts: { keepExpand?: boolean; keepSelection?: boolean } = {}) {
  loading.value = true
  try {
    const res = await fsFullTree(props.rj)
    rootName.value = res.root_name
    tree.value = res.children
    // 默认只展开作品根目录，子文件夹由用户自己点开
    if (!opts.keepExpand) expanded.value = new Set([''])
    if (!opts.keepSelection) selected.value = new Set()
  } catch (e) {
    ElMessage.error('读取目录失败：' + (e as Error).message)
  } finally {
    loading.value = false
  }
}

function reload() {
  void loadTree({ keepExpand: true, keepSelection: true })
}

function onOpen() {
  selected.value = new Set()
  expanded.value = new Set([''])
  void loadTree()
}

function onClosed() {
  pickerVisible.value = false
  treeData.value = []
  dragRel.value = null
  dropRel.value = null
  window.clearTimeout(hoverTimer)
}

function expandAll() {
  const dirs = new Set<string>([''])
  collectDirs(tree.value, dirs)
  expanded.value = dirs
}

function collapseAll() {
  expanded.value = new Set([''])
}

function toggle(node: FsNode) {
  if (node.type !== 'dir' || !node.children.length) return
  const next = new Set(expanded.value)
  if (next.has(node.rel)) next.delete(node.rel)
  else next.add(node.rel)
  expanded.value = next
}

function toggleSelect(node: FsNode, v: boolean) {
  const next = new Set(selected.value)
  if (v) next.add(node.rel)
  else next.delete(node.rel)
  selected.value = next
}

// ---- 拖拽移动 ----
function onDragStart(node: FsNode, e: DragEvent) {
  if (node.rel === '') {
    e.preventDefault()
    return
  }
  dragRel.value = node.rel
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', node.rel)
  }
}

function onDragOver(node: FsNode, e: DragEvent) {
  if (node.type !== 'dir') return
  const src = dragRel.value
  if (!src || src === node.rel) return
  if (node.rel.startsWith(`${src}/`)) return // 不能拖进自己的子目录
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  dropRel.value = node.rel
  // 悬停在折叠的文件夹上 600ms 自动展开
  if (!expanded.value.has(node.rel)) {
    window.clearTimeout(hoverTimer)
    hoverTimer = window.setTimeout(() => {
      const next = new Set(expanded.value)
      next.add(node.rel)
      expanded.value = next
    }, 600)
  }
}

function onDragLeave(node: FsNode) {
  if (dropRel.value === node.rel) dropRel.value = null
  window.clearTimeout(hoverTimer)
}

function onDragEnd() {
  dragRel.value = null
  dropRel.value = null
  window.clearTimeout(hoverTimer)
}

async function onDrop(node: FsNode, e: DragEvent) {
  e.preventDefault()
  const src = dragRel.value
  onDragEnd()
  if (!src || node.type !== 'dir' || src === node.rel) return
  if (node.rel.startsWith(`${src}/`)) {
    ElMessage.warning('不能移动到自身或子目录内')
    return
  }
  try {
    await fsMove(props.rj, src, node.rel)
    ElMessage.success(node.rel ? `已移动到「${node.name}」` : '已移动到作品根目录')
    void loadTree({ keepExpand: true, keepSelection: false })
    emit('changed')
  } catch (err) {
    ElMessage.error('移动失败：' + (err as Error).message)
  }
}

// ---- 改名 ----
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

async function renameNode(node: FsNode) {
  const name = await promptRename(
    node.rel ? `重命名「${node.name}」` : `重命名作品文件夹「${node.name}」`,
    node.name
  )
  if (!name) return
  if (!node.rel) {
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
    await fsRename(props.rj, node.rel, name)
    ElMessage.success('已改名')
    void loadTree({ keepExpand: true, keepSelection: false })
    emit('changed')
  } catch (e) {
    ElMessage.error('改名失败：' + (e as Error).message)
  }
}

// ---- 移动 / 复制（按钮方式，目标用树选择） ----
async function openPicker(node: FsNode, mode: 'move' | 'copy') {
  pickerMode.value = mode
  pickerEntry.value = node
  pickerTarget.value = ''
  pickerVisible.value = true
  try {
    const t = await fsDirTree(props.rj)
    treeData.value = [{ name: `${t.root_name}（作品根目录）`, rel: '', children: t.children }]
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
    void loadTree({ keepExpand: true, keepSelection: false })
    emit('changed')
  } catch (e) {
    ElMessage.error((pickerMode.value === 'move' ? '移动失败：' : '复制失败：') + (e as Error).message)
  } finally {
    acting.value = false
  }
}

// ---- 下载 ----
function triggerDownload(url: string) {
  const a = document.createElement('a')
  a.href = url
  a.download = ''
  document.body.appendChild(a)
  a.click()
  a.remove()
}

function downloadNode(node: FsNode) {
  if (node.type === 'file') triggerDownload(fsDownloadUrl(props.rj, node.rel))
  else triggerDownload(fsZipUrl(props.rj, [node.rel || '.']))
}

function downloadSelected() {
  const rels = [...selected.value]
  if (!rels.length) return
  if (rels.length === 1) triggerDownload(fsDownloadUrl(props.rj, rels[0]))
  else triggerDownload(fsZipUrl(props.rj, rels))
}

async function downloadAll() {
  try {
    await ElMessageBox.confirm(
      '将把整个作品文件夹打包成 zip 下载，文件较多或较大时需要等一会儿（不压缩，仅打包）。继续？',
      '下载整包',
      { type: 'warning', confirmButtonText: '开始打包', cancelButtonText: '取消' }
    )
  } catch {
    return
  }
  packing.value = true
  try {
    triggerDownload(fsZipUrl(props.rj, ['.']))
  } finally {
    window.setTimeout(() => {
      packing.value = false
    }, 1500)
  }
}
</script>

<style scoped>
.bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.bar-left,
.bar-right {
  display: flex;
  align-items: center;
  gap: 6px;
}
.hint {
  font-size: 12px;
  color: var(--muted);
}
.tree-head,
.fs-row {
  display: flex;
  align-items: center;
  min-height: 30px;
  font-size: 13px;
}
.tree-head {
  height: 30px;
  color: var(--muted);
  font-size: 12px;
  border-bottom: 1px solid var(--border);
}
.col-name {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
}
.col-size {
  width: 96px;
  text-align: right;
  color: var(--muted);
  font-size: 12px;
  flex: 0 0 96px;
}
.col-time {
  width: 158px;
  color: var(--muted);
  font-size: 12px;
  flex: 0 0 158px;
  padding-left: 8px;
}
.col-act {
  width: 208px;
  flex: 0 0 208px;
  display: flex;
  align-items: center;
  gap: 2px;
}
.col-check {
  width: 52px;
  flex: 0 0 52px;
  display: flex;
  justify-content: center;
}
.tree {
  max-height: 62vh;
  overflow: auto;
  padding: 2px 0;
  position: relative;
  /* 连接线用高对比浅色（深色面板上反色），不然 #2a2e37 几乎看不见 */
  --tree-line: rgba(255, 255, 255, 0.34);
}
.fs-row:hover {
  background: rgba(255, 255, 255, 0.06);
}
.fs-row.is-root {
  font-weight: 600;
}
.fs-row.is-dragging {
  opacity: 0.45;
}
.fs-row.drop-target {
  background: var(--accent-soft);
  box-shadow: inset 0 0 0 1px var(--accent);
}
.gutter {
  display: flex;
  flex: 0 0 auto;
  align-self: stretch;
}
.g {
  position: relative;
  width: 16px;
  flex: 0 0 16px;
  align-self: stretch;
}
.g.line::before {
  content: '';
  position: absolute;
  left: 7px;
  top: 0;
  bottom: 0;
  border-left: 1px solid var(--tree-line);
}
.elbow::before {
  content: '';
  position: absolute;
  left: 7px;
  top: 0;
  bottom: 0;
  border-left: 1px solid var(--tree-line);
}
.elbow.last::before {
  bottom: 50%;
}
.elbow::after {
  content: '';
  position: absolute;
  left: 7px;
  top: 50%;
  width: 9px;
  border-top: 1px solid var(--tree-line);
}
/* 操作按钮反色：深色底上用浅色字，悬停再转主题色 */
.col-act :deep(.el-button.is-link) {
  color: var(--text);
  font-weight: 500;
  opacity: 0.85;
  padding: 2px 4px;
}
.col-act :deep(.el-button.is-link:hover) {
  color: var(--accent);
  opacity: 1;
  background: rgba(110, 168, 254, 0.14);
  border-radius: 4px;
}
.toggle {
  width: 14px;
  flex: 0 0 14px;
  text-align: center;
  color: var(--text);
  opacity: 0.8;
  cursor: pointer;
  user-select: none;
  font-size: 12px;
}
.toggle.empty {
  cursor: default;
  opacity: 0;
}
/* 图标沿用侧边栏 / 作品详情那套线性图标包，并按类型上色以便区分 */
.node-icon {
  width: 15px;
  height: 15px;
  margin-right: 7px;
  flex: 0 0 15px;
  color: var(--muted);
}
.ic-music {
  color: #8db8ff;
}
.ic-image {
  color: #7dd6a4;
}
.ic-video {
  color: #f0a868;
}
.ic-text {
  color: #cfd8e6;
}
.ic-archive {
  color: #e2c76b;
}
.ic-folder {
  color: #a8b8cf;
}
.ic-file {
  color: var(--muted);
}
.node-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}
.empty {
  padding: 20px 0;
  text-align: center;
  color: var(--muted);
  font-size: 13px;
}
.tip {
  margin-top: 8px;
  font-size: 12px;
  color: var(--muted);
}
/*
 * 与文件操作主窗口保持一致：目标选择浮层不做放大 / 缩小动画。
 * 显式关掉自身与目录树展开的过渡 —— el-tree 的展开用的是高度过渡，
 * 浮层刚打开时整棵树从 0 撑开，看起来就像窗口在“长大 / 缩小”。
 */
.picker-overlay,
.picker-panel {
  animation: none;
  transition: none;
}
.picker-tree :deep(.el-tree-node__children) {
  transition: none !important;
}
.picker-overlay {
  position: fixed;
  inset: 0;
  z-index: 3000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.5);
}
/* 不透明底色：叠在毛玻璃对话框上不会被“洗灰”，文字对比度稳定 */
.picker-panel {
  width: 520px;
  max-width: calc(100vw - 40px);
  max-height: calc(100% - 32px);
  overflow: auto;
  background: #1b1e24;
  color: var(--panel-fg);
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 14px;
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.55);
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.picker-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.picker-title {
  font-size: 15px;
  font-weight: 600;
}
.picker-close {
  background: transparent;
  border: none;
  color: var(--panel-fg);
  opacity: 0.6;
  cursor: pointer;
  font-size: 13px;
  line-height: 1;
  padding: 4px 6px;
  border-radius: 6px;
}
.picker-close:hover {
  opacity: 1;
  background: rgba(255, 255, 255, 0.08);
}
.picker-src {
  font-size: 12px;
  color: var(--panel-muted);
  word-break: break-all;
}
.picker-src span {
  color: var(--panel-fg);
}
.picker-tree {
  max-height: 46vh;
  overflow: auto;
  padding: 6px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 10px;
}
.picker-tree :deep(.el-tree) {
  background: transparent;
  color: var(--panel-fg);
  --el-tree-node-hover-bg-color: rgba(255, 255, 255, 0.08);
}
.picker-tree :deep(.el-tree-node__content) {
  height: 30px;
  border-radius: 6px;
}
.picker-tree :deep(.el-tree-node.is-current > .el-tree-node__content) {
  background: rgba(110, 168, 254, 0.2);
}
.picker-tree :deep(.el-tree-node__expand-icon) {
  color: var(--panel-muted);
}
.picker-tree :deep(.el-tree-node__expand-icon.is-leaf) {
  color: transparent;
}
.picker-tree :deep(.el-tree__empty-text) {
  color: var(--panel-muted);
}
.tree-node {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}
.picker-folder {
  width: 14px;
  height: 14px;
  color: #a8b8cf;
}
.picker-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.picker-target {
  font-size: 12px;
  color: var(--panel-muted);
  word-break: break-all;
  text-align: left;
}
.picker-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
}
.picker-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}
</style>
