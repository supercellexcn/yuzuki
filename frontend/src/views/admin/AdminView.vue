<template>
  <div class="admin">
    <div class="head" v-contrast>
      <h2 class="page-title">管理功能</h2>
      <span class="hint">隐藏的作品 / 系列 / 社团 / 声优 / 标签，不会再在媒体库、搜索、播放历史中出现。</span>
    </div>

    <el-tabs v-model="tab" class="tabs" v-contrast.top>
      <el-tab-pane label="作品管理" name="works">
        <WorksAdmin v-if="tab === 'works'" />
      </el-tab-pane>
      <el-tab-pane label="系列管理" name="series">
        <SeriesAdmin v-if="tab === 'series'" />
      </el-tab-pane>
      <el-tab-pane label="社团管理" name="circles">
        <CirclesAdmin v-if="tab === 'circles'" />
      </el-tab-pane>
      <el-tab-pane label="声优管理" name="actors">
        <ActorsAdmin v-if="tab === 'actors'" />
      </el-tab-pane>
      <el-tab-pane label="标签管理" name="tags">
        <TagsAdmin v-if="tab === 'tags'" />
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useIsMobile } from '../../composables/useIsMobile'
import WorksAdmin from './WorksAdmin.vue'
import SeriesAdmin from './SeriesAdmin.vue'
import CirclesAdmin from './CirclesAdmin.vue'
import ActorsAdmin from './ActorsAdmin.vue'
import TagsAdmin from './TagsAdmin.vue'

const router = useRouter()
const isMobile = useIsMobile()
const tab = ref('works')

// 管理功能仅桌面端：进入后若窗口变为移动端宽度，立即跳回媒体库
watch(isMobile, (m) => {
  if (m) router.replace({ name: 'library' })
})
</script>

<style scoped>
.admin {
  display: flex;
  flex-direction: column;
  gap: 14px;
  flex: 1;
  min-height: 0;
}
.head {
  display: flex;
  align-items: baseline;
  gap: 14px;
  flex-wrap: wrap;
}
.page-title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  color: var(--panel-fg);
}
.hint {
  font-size: 13px;
  color: var(--panel-muted);
}
.tabs {
  min-height: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
}
/* Tab 内容撑满剩余高度：内部列表自己定高滚动，页面不滚动 */
.tabs :deep(.el-tabs__content) {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.tabs :deep(.el-tab-pane) {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
/* 让未选中的管理板块清晰可辨，选中项用底色胶囊高亮 */
.tabs :deep(.el-tabs__header) {
  margin-bottom: 18px;
}
.tabs :deep(.el-tabs__nav-wrap::after) {
  background-color: rgba(255, 255, 255, 0.12);
  height: 1px;
}
.tabs :deep(.el-tabs__item) {
  height: 40px;
  line-height: 40px;
  padding: 0 22px;
  margin-right: 8px;
  font-size: 15px;
  font-weight: 600;
  color: var(--panel-muted);
  border-radius: 8px 8px 0 0;
  transition: color var(--anim-duration), background var(--anim-duration);
}
/* Element Plus 默认把首个 Tab 的左内边距、末个 Tab 的右内边距清 0，
   选中胶囊因此在「作品管理」「标签管理」上左右不对称、文字偏出中心；
   这里把首尾两个 Tab 的内边距补回，与其他 Tab 一致 */
.tabs :deep(.el-tabs__header .el-tabs__item:nth-child(2)),
.tabs :deep(.el-tabs__header .el-tabs__item:last-child) {
  padding: 0 22px;
}
.tabs :deep(.el-tabs__item:hover) {
  color: var(--panel-fg);
  /* 中性叠加色：浅色壁纸与深色壁纸上都能看出悬停 */
  background: rgba(127, 127, 127, 0.18);
}
.tabs :deep(.el-tabs__item.is-active) {
  color: var(--accent);
  font-weight: 700;
  background: var(--accent-soft);
}
.tabs :deep(.el-tabs__active-bar) {
  display: none;
}
</style>

<!--
  分页间距：Element Plus 默认页码之间没有外边距、页码与「下一页」箭头也紧贴，
  读起来挤成一团。这里整体拉开，只作用于 .admin 内部，不影响其他页面的分页。
-->
<style>
.admin .el-pagination {
  --el-pagination-item-gap: 10px;
  /* 页码/翻页按钮的圆角跟旁边的「每页条数」下拉一致（EP 默认只有 2px） */
  --el-pagination-border-radius: var(--el-border-radius-base);
}
.admin .el-pagination .el-pager {
  margin: 0 4px;
}
.admin .el-pagination .el-pager li {
  margin: 0 2px;
}
</style>
