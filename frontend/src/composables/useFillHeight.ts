import { onBeforeUnmount, onMounted, ref, type Ref } from 'vue'

/**
 * 把容器的可用像素高度喂给 `el-table` 的 `height`。
 *
 * 用途：管理页的列表区域固定高度 —— 表头固定、内容在表格内部滚动，
 * 页面本身不再滚动（底部分页因此始终可见）。容器侧负责「定高」
 * （`flex: 1` + `min-height: 0`），这里只测量它的 `clientHeight`，
 * 并在窗口 / 侧栏 / 筛选栏换行导致尺寸变化时同步更新。
 */
export function useFillHeight(target: Ref<HTMLElement | null>, minHeight = 140) {
  const height = ref(minHeight)
  let observer: ResizeObserver | null = null

  function measure() {
    const el = target.value
    if (!el) return
    const h = Math.floor(el.clientHeight)
    height.value = h > 0 ? Math.max(minHeight, h) : minHeight
  }

  onMounted(() => {
    measure()
    if (typeof ResizeObserver === 'undefined' || !target.value) return
    observer = new ResizeObserver(measure)
    observer.observe(target.value)
  })

  onBeforeUnmount(() => {
    observer?.disconnect()
    observer = null
  })

  return height
}
