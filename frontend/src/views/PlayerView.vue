<template>
  <div class="player-view">
    <div v-if="loading" class="empty">加载中…</div>
    <div v-else-if="!work" class="empty">未找到作品</div>

    <template v-else>
      <!-- 详情整页居中：封面在左，信息以「字段网格 + 字段行」排布 -->
      <div class="detail">
        <div class="header">
          <div class="cover">
            <img v-if="work.cover_url" :src="authedUrl(work.cover_url)" :alt="work.title" />
            <div v-else class="cover-placeholder">{{ work.rj_code }}</div>
            <FavoriteStar :rj="work.rj_code" />
          </div>
          <div class="info">
            <h1 class="title">{{ work.title || work.rj_code }}</h1>
            <!-- 移动端：社团～价格 这一段默认折叠，点下方三点条展开；桌面端始终展开 -->
            <button
              v-if="isMobile"
              type="button"
              class="meta-toggle"
              :aria-expanded="metaOpen"
              :title="metaOpen ? '收起作品信息' : '展开作品信息'"
              @click="metaOpen = !metaOpen"
            >
              <span class="dots" aria-hidden="true"><i /><i /><i /></span>
            </button>
            <div class="meta-collapse" :class="{ open: !isMobile || metaOpen }">
              <div class="meta-block">
                <div class="meta-row" v-if="work.circle">
                  <span class="label">社团</span>
                  <span class="value link" @click="goCircle(work.circle)">{{ work.circle }}</span>
                  <el-tag
                    size="small"
                    class="fav-tag"
                    @click.stop="fav('circle', work.circle)"
                    >{{ favorites.isFav('circle', work.circle) ? '−' : '+' }}</el-tag
                  >
                </div>
                <div class="meta-row" v-if="work.release_date">
                  <span class="label">发售日</span>{{ work.release_date }}
                </div>
                <div class="meta-row" v-if="work.series">
                  <span class="label">系列</span>
                  <span class="value link" @click="goSeries(work.series)">{{ work.series }}</span>
                </div>
                <div class="meta-row" v-if="work.sales_count != null">
                  <span class="label">销量</span>{{ work.sales_count.toLocaleString() }}
                </div>
                <!-- 评分：rating 为 null 表示没抓到（不显示）；0 表示确实没有评分 -->
                <div class="meta-row" v-if="work.rating != null">
                  <span class="label">评分</span>
                  <template v-if="work.rating > 0">
                    <span class="rating">
                      <span class="rating-star">★</span>{{ formatRating(work.rating) }}
                    </span>
                    <span v-if="work.rating_count != null" class="rating-note">{{
                      formatRatingNote(work.rating_count)
                    }}</span>
                  </template>
                  <span v-else class="rating-note">暂无评分</span>
                </div>
                <!-- 价格：null 表示没抓到（不显示）；0 表示确实免费 -->
                <div class="meta-row" v-if="work.price != null">
                  <span class="label">价格</span>{{ formatPrice(work.price) }}
                </div>
              </div>
            </div>
            <div class="meta-row" v-if="work.actors.length">
              <span class="label">声优</span>
              <el-tag
                v-for="a in work.actors"
                :key="a"
                size="small"
                class="clickable tag-actor tag-favable"
                @click="goActor(a)"
                >{{ a }}<span class="fav-toggle" @click.stop="fav('actor', a)">{{
                  favorites.isFav('actor', a) ? '−' : '+'
                }}</span></el-tag
              >
            </div>
            <div class="meta-row" v-if="work.tags.length">
              <span class="label">类型</span>
              <el-tag
                v-for="t in work.tags"
                :key="t.name + t.category"
                size="small"
                class="clickable tag-favable"
                :class="{
                  'tag-custom': t.category === CUSTOM_TAG,
                  'tag-genre': t.category !== CUSTOM_TAG,
                }"
                @click="goTag(t.name)"
                >{{ t.name }}<span
                  class="fav-toggle"
                  @click.stop="fav('tag', t.name, t.category)"
                  >{{ favorites.isFav('tag', t.name, t.category) ? '−' : '+' }}</span
                ></el-tag
              >
            </div>
          </div>
        </div>

        <div class="section-title">文件（{{ work.files.length }}）</div>
        <FileList
          :files="work.files"
          :rj="work.rj_code"
          :work="work"
          @open-image="openImage"
          @image-longpress="openImageActions"
        />

        <template v-if="recommendationEnabled">
          <div class="section-title">相关推荐</div>
          <div class="rec-block">
            <div v-if="recommendationsLoading" class="rec-empty">加载中…</div>
            <div v-else-if="!recommendations.length" class="rec-empty">
              暂无相关推荐，可在「设置」中开启或立即计算推荐。
            </div>
            <div
              v-else
              ref="recRef"
              class="rec"
              :class="{ dragging: recDragging }"
              @pointerdown="onRecPointerDown"
              @click.capture="onRecClickCapture"
            >
              <!-- 复用作品卡片，展示完整信息（不再展示推荐理由） -->
              <WorkCard v-for="r in recommendations" :key="r.rj_code" :work="r" class="rec-card" />
            </div>
          </div>
        </template>
      </div>
    </template>

    <!-- 长按文件列表里的图片 → 在按下的位置就地弹出动作菜单（与筛选弹框同形态） -->
    <el-popover
      v-model:visible="actionVisible"
      :virtual-ref="actionVirtualRef"
      virtual-triggering
      placement="bottom-start"
      :width="180"
      popper-class="image-action-popper"
      :arrow-offset="18"
    >
      <ImageActions menu @pick="runImageAction" />
    </el-popover>

    <ImageViewer
      :rj="rj"
      :files="imageFiles"
      :index="imageIndex"
      @update:index="(v) => (imageIndex = v)"
      @close="imageFiles = []"
      @changed="refreshCover"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getWork, authedUrl, getRecommendations } from '../api'
import { CUSTOM_TAG } from '../api/types'
import type { WorkDetail, MediaFile, RecommendationItem } from '../api/types'
import { useLibraryStore } from '../stores/library'
import { usePlayerStore } from '../stores/player'
import { useSettingsStore } from '../stores/settings'
import { useFavoritesStore } from '../stores/favorites'
import { useFavorite } from '../composables/useFavorite'
import { useImageActions, type ImageActionKind } from '../composables/useImageActions'
import { useIsMobile } from '../composables/useIsMobile'
import { formatPrice, formatRating, formatRatingNote } from '../utils/format'
import FileList from '../components/FileList.vue'
import ImageViewer from '../components/ImageViewer.vue'
import ImageActions from '../components/ImageActions.vue'
import WorkCard from '../components/WorkCard.vue'
import FavoriteStar from '../components/FavoriteStar.vue'

const route = useRoute()
const router = useRouter()
const library = useLibraryStore()
const player = usePlayerStore()
const settingsStore = useSettingsStore()
const favorites = useFavoritesStore()
const { fav } = useFavorite()
const { run: runImageActionRaw } = useImageActions()

const work = ref<WorkDetail | null>(null)
const loading = ref(true)
// 移动端：社团～价格 这段信息默认折叠（桌面端始终展开，按钮也不渲染）
const isMobile = useIsMobile()
const metaOpen = ref(false)
// 图片查看器：当前作品「同一目录」的图片列表 + 正在看的下标（支持上一张/下一张）
const imageFiles = ref<MediaFile[]>([])
const imageIndex = ref(0)
const recommendations = ref<RecommendationItem[]>([])
const recommendationsLoading = ref(false)
const recommendationEnabled = ref(false)
const recRef = ref<HTMLElement | null>(null)
const recDragging = ref(false)

const rj = computed(() => String(route.params.rj))

/** 加载推荐功能开关（组件可能跨作品复用，只需加载一次）。 */
let settingsLoaded = false
async function ensureSettings(): Promise<void> {
  if (settingsLoaded) return
  try {
    const s = await settingsStore.load()
    recommendationEnabled.value = !!s?.recommendation_enabled
    settingsLoaded = true
  } catch {
    recommendationEnabled.value = false
  }
}

async function loadRecommendations() {
  recommendationsLoading.value = true
  recommendations.value = []
  try {
    const res = await getRecommendations(rj.value)
    recommendations.value = res.recommendations
  } catch {
    recommendations.value = []
  } finally {
    recommendationsLoading.value = false
  }
}

async function load() {
  loading.value = true
  work.value = null
  // 换作品时信息区回到折叠态，避免沿用上一部作品的展开状态
  metaOpen.value = false
  try {
    const [w] = await Promise.all([getWork(rj.value), ensureSettings()])
    work.value = w
    // 让底部播放条显示当前作品封面
    if (player.current && player.current.rj === rj.value) {
      player.current.work = work.value
    }
    if (recommendationEnabled.value) await loadRecommendations()
  } finally {
    loading.value = false
  }
}
load()
// 同组件内切换作品（如点击底部播放条跳转）时重新加载
watch(rj, () => load())

function goCircle(name: string) {
  library.addCondition('circle', name)
  router.push({ name: 'library' })
}
function goSeries(name: string) {
  library.addCondition('series', name)
  router.push({ name: 'library' })
}
function goActor(name: string) {
  library.addCondition('actor', name)
  router.push({ name: 'library' })
}
function goTag(name: string) {
  library.addCondition('tag', name)
  router.push({ name: 'library' })
}
/** 文件所在目录（rel_path 去掉文件名）。 */
function dirOf(f: MediaFile): string {
  const i = f.rel_path.lastIndexOf('/')
  return i >= 0 ? f.rel_path.slice(0, i) : ''
}

function openImage(f: MediaFile) {
  // 只在「被点图片的同一目录」内左右切换，不跨目录收集整个作品
  const dir = dirOf(f)
  const list = (work.value?.files || []).filter(
    (x) => x.is_dir !== 1 && x.kind === 'image' && dirOf(x) === dir
  )
  const idx = list.findIndex((x) => x.id === f.id)
  imageFiles.value = list
  imageIndex.value = idx >= 0 ? idx : 0
}

// ---- 图片动作：设为封面 / 桌面壁纸 / 移动壁纸 ----
/** 长按图片时待选的动作目标 */
const actionTarget = ref<MediaFile | null>(null)
/** 动作菜单是否显示 */
const actionVisible = ref(false)
/** 长按按下的位置（视口坐标），用作 popover 的虚拟触发点 */
const actionPos = ref({ x: 0, y: 0 })

/** el-popover 的虚拟触发点：一个零尺寸矩形，定位在长按处。 */
const actionVirtualRef = computed(() => ({
  getBoundingClientRect: () =>
    ({
      top: actionPos.value.y,
      left: actionPos.value.x,
      bottom: actionPos.value.y,
      right: actionPos.value.x,
      x: actionPos.value.x,
      y: actionPos.value.y,
      width: 0,
      height: 0,
      toJSON: () => ({}),
    }) as DOMRect,
}))

function openImageActions(f: MediaFile, ev?: PointerEvent) {
  actionTarget.value = f
  if (ev) actionPos.value = { x: ev.clientX, y: ev.clientY }
  actionVisible.value = true
}

/**
 * 点弹层以外的地方 / 按 Esc → 收起动作菜单。
 * 用 virtual-triggering 时 el-popover 不会自己装「点击外部关闭」（那套逻辑挂在
 * 触发元素上，而我们的触发元素是个虚拟点），所以这里手动处理。
 * 用捕获阶段：先于其它 pointerdown 处理，避免与长按指令的拦截相互打架。
 */
function onGlobalPointerDown(e: PointerEvent) {
  if (!actionVisible.value) return
  if ((e.target as HTMLElement | null)?.closest('.image-action-popper')) return
  actionVisible.value = false
}
function onGlobalKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') actionVisible.value = false
}
onMounted(() => {
  document.addEventListener('pointerdown', onGlobalPointerDown, true)
  document.addEventListener('keydown', onGlobalKeydown)
})
onUnmounted(() => {
  document.removeEventListener('pointerdown', onGlobalPointerDown, true)
  document.removeEventListener('keydown', onGlobalKeydown)
})

/** 动作改动后给封面 URL 加时间戳，让页面上的封面立即刷新（缓存击穿）。 */
function refreshCover() {
  if (work.value) work.value.cover_url = `/api/cover/${work.value.rj_code}?v=${Date.now()}`
}

/** 菜单里选中动作后执行，随后刷新封面。 */
async function runImageAction(kind: ImageActionKind) {
  const f = actionTarget.value
  actionVisible.value = false // 先收起菜单，再弹二次确认
  if (!f || !work.value) return
  if (await runImageActionRaw(kind, work.value.rj_code, f)) refreshCover()
}

/**
 * 推荐卡片用 WorkCard 渲染（点击即跳转），拖拽滑动时需吞掉随之而来的 click。
 * 用捕获阶段拦截：拖拽结束的 pointerup 与 click 在同一帧内先后触发，
 * 而 recDragging 要等 setTimeout(0) 才复位，因此这里读到的仍是 true。
 */
function onRecClickCapture(e: MouseEvent) {
  if (!recDragging.value) return
  e.stopPropagation()
  e.preventDefault()
}

/** 推荐条鼠标拖拽滑动（触屏走原生滚动），与媒体库「最近播放」一致。 */
function onRecPointerDown(e: PointerEvent) {
  if (e.pointerType !== 'mouse' || e.button !== 0) return
  const el = recRef.value
  if (!el) return
  const pointerId = e.pointerId
  const startX = e.clientX
  const startScroll = el.scrollLeft
  let moved = false
  let captured = false

  const cleanup = () => {
    el.removeEventListener('pointermove', onMove)
    el.removeEventListener('pointerup', onUp)
    el.removeEventListener('pointercancel', onCancel)
    if (captured) {
      try {
        el.releasePointerCapture(pointerId)
      } catch {
        /* 忽略 */
      }
    }
    if (moved) {
      // 拖拽结束后的 click 应被吞掉；等本次 click 派发完再复位标志
      setTimeout(() => {
        recDragging.value = false
      }, 0)
    }
  }
  const onMove = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return
    const dx = ev.clientX - startX
    if (!moved && Math.abs(dx) > 5) {
      moved = true
      recDragging.value = true
      // 超过阈值后再捕获，保证拖出容器/窗口也能收到 pointerup，且不影响普通点击
      try {
        el.setPointerCapture(pointerId)
        captured = true
      } catch {
        /* 忽略 */
      }
    }
    if (moved) el.scrollLeft = startScroll - dx
  }
  const onUp = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return
    cleanup()
  }
  const onCancel = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return
    cleanup()
  }

  el.addEventListener('pointermove', onMove)
  el.addEventListener('pointerup', onUp)
  el.addEventListener('pointercancel', onCancel)
}
</script>

<style scoped>
.player-view {
  display: flex;
  flex-direction: column;
  gap: 16px;
  /* 关闭滚动锚定：收起文件夹时浏览器补偿 scrollTop 会把上方详情拽下来 */
  overflow-anchor: none;
}
/* 详情整页收成一列居中，宽度固定上限，避免大屏上信息被拉得过散 */
.detail {
  width: 100%;
  max-width: 1320px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.header {
  display: flex;
  gap: 24px;
  /* 封面放大后中等宽度放不下一行：信息区不足 320px 时自动换行到封面下方 */
  flex-wrap: wrap;
  /*
   * 作品信息区加一层主题底色，避免文字直接压在壁纸上看不清。
   * 这里给不透明度设了下限（0.78）：面板调得很透时，底色几乎等于壁纸，
   * 而 --panel-fg 是按「不透明面板色」算的反色，两者对不上就会出现
   * 浅色壁纸 + 浅色字。下限保证反色结果与实际观感一致。
   */
  background: var(--panel);
  background: rgba(var(--panel-rgb), max(var(--panel-alpha), 0.78));
  /* 文字颜色必须跟着面板底色走：深色主题色下自动变深字，浅色下变白字 */
  color: var(--panel-fg);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 16px;
}
.cover {
  /* 固定正方形：显式给宽高成比例，且不被 flex 拉伸成竖长条 */
  width: 440px;
  height: 440px;
  flex: 0 0 440px;
  align-self: flex-start;
  border-radius: 10px;
  overflow: hidden;
  position: relative;
  background: #0d0f12;
}
.cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.cover-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--muted);
}
.info {
  flex: 1;
  min-width: 320px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.title {
  margin: 0 0 6px;
  font-size: 24px;
  font-weight: 700;
}
.meta-row {
  font-size: 15px;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
/* 移动端信息折叠条：一整条横向分隔线，中间三个小点（左右线条由 ::before / ::after 撑开） */
.meta-toggle {
  width: 100%;
  height: 16px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0;
  border: none;
  background: none;
  color: var(--panel-muted);
  cursor: pointer;
}
.meta-toggle::before,
.meta-toggle::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--border);
  transition: background var(--anim-duration) ease;
}
.meta-toggle:hover {
  color: var(--accent);
}
.meta-toggle:hover::before,
.meta-toggle:hover::after {
  background: var(--accent);
}
.meta-toggle .dots {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: none;
}
.meta-toggle .dots i {
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: currentColor;
}
/* 展开 / 收起：grid-template-rows 0fr ↔ 1fr，不需要固定高度也能平滑过渡 */
.meta-collapse {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition: grid-template-rows var(--anim-duration) ease, opacity var(--anim-duration) ease;
}
.meta-collapse.open {
  grid-template-rows: 1fr;
  opacity: 1;
}
.meta-collapse > .meta-block {
  overflow: hidden;
  min-height: 0;
}
/* 折叠块：内部字段行间距与 .info 保持一致 */
.meta-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.label {
  /* 字段名：面板前景色的弱化版，随面板底色自动反色 */
  color: var(--panel-muted);
}
.clickable {
  cursor: pointer;
}
/*
 * 声优 / 类型标签配色：与作品卡片保持一致（可在设置里改）。
 * 通过覆盖 Element Plus 的标签 CSS 变量实现，其余（尺寸/圆角）沿用组件样式。
 */
.tag-actor {
  --el-tag-bg-color: var(--tag-actor-bg);
  --el-tag-text-color: var(--tag-actor-fg);
  --el-tag-border-color: transparent;
}
.tag-genre {
  --el-tag-bg-color: var(--tag-genre-bg);
  --el-tag-text-color: var(--tag-genre-fg);
  --el-tag-border-color: transparent;
}
/* 标签内的收藏 +/−：让右侧自成正方形区域，左边用渐隐分割线隔开 */
.el-tag.tag-favable {
  padding-right: 0;
}
.fav-toggle {
  width: 22px;
  height: 22px;
  margin-left: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  position: relative;
  flex-shrink: 0;
  font-weight: 700;
  cursor: pointer;
}
.fav-toggle::before {
  content: '';
  position: absolute;
  left: 0;
  top: 50%;
  width: 1px;
  height: 62%;
  transform: translateY(-50%);
  background: linear-gradient(
    180deg,
    transparent,
    currentColor 35%,
    currentColor 65%,
    transparent
  );
  opacity: 0.4;
}
.fav-toggle:hover {
  color: var(--accent);
}
/* 社团后的方形 +/- 标签：主题色、单字、小正方形 */
.fav-tag {
  --el-tag-bg-color: var(--accent);
  --el-tag-text-color: var(--accent-fg);
  --el-tag-border-color: transparent;
  width: 22px;
  height: 22px;
  padding: 0;
  justify-content: center;
  font-weight: 700;
  cursor: pointer;
}
/* 可筛选的文字（社团名 / 系列名）：点击判定范围只到文字本身，不再占满整行 */
.meta-row .link {
  cursor: pointer;
}
.meta-row .link:hover {
  color: var(--accent);
}
/* 评分：星标用固定金色（评分语义色，不随主题变），数值加粗、评论数用弱化色 */
.rating {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-weight: 600;
}
.rating-star {
  color: #f0a13a;
  line-height: 1;
}
.rating-note {
  color: var(--panel-muted);
  font-size: 13px;
}
.section-title {
  font-size: 16px;
  font-weight: 600;
  margin-top: 8px;
}
.empty {
  padding: 60px 0;
  text-align: center;
  color: var(--muted);
}
.rec-block {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.rec {
  display: flex;
  gap: 12px;
  overflow-x: auto;
  padding-bottom: 4px;
}
/*
 * 图片模式下销量火焰有 2/3 在卡片上边框外侧；
 * .rec 是横向滚动容器（overflow-x: auto 会同时裁切纵向溢出），
 * 给它留出顶部空间，火焰才不会被切掉。
 */
html.image-only .rec {
  padding-top: 18px;
}
.rec.dragging {
  cursor: grabbing;
  user-select: none;
  scroll-behavior: auto;
}
/* 推荐卡片：固定宽度（跟随卡片尺寸设置），横向滚动 */
.rec-card {
  flex: 0 0 var(--card-min-width);
}
.rec-empty {
  padding: 20px 0;
  text-align: center;
  color: var(--muted);
  font-size: 14px;
}
@media (max-width: 640px) {
  .header {
    flex-direction: column;
  }
  /* 竖排时不再需要「最小 320px」这条换行阈值，否则窄屏会把面板撑出横向滚动 */
  .info {
    min-width: 0;
  }
  /* 窄屏：封面铺满内容区宽度，靠 aspect-ratio 保持正方形（宽高必须一起自适应） */
  .cover {
    width: 100%;
    height: auto;
    flex: none;
    aspect-ratio: 1 / 1;
  }
}
</style>

<!--
  长按图片的动作菜单：弹层被 teleport 到 body，作用域样式够不到外层面板，所以这段是全局的。
  内边距归零 → 菜单行通到面板边缘（分隔线才是通栏的）；圆角放大到 12px。
-->
<style>
.image-action-popper {
  --el-popover-padding: 0;
  --el-popover-border-radius: 12px;
}
</style>
