<template>
  <div
    class="work-card"
    :class="{ 'history-card': isHistory }"
    :id="'wc-' + work.id"
    @click="go"
  >
    <div class="cover">
      <img v-if="work.cover_url" :src="authedUrl(work.cover_url)" :alt="work.title" loading="lazy" />
      <div v-else class="cover-placeholder">{{ work.rj_code }}</div>
      <!-- 封面左上角：RJ 号 + 收藏星胶囊（点星切换收藏，点 RJ 号仍打开作品） -->
      <div class="card-badge" :title="`RJ 号：${work.rj_code}`">
        <span class="badge-rj">{{ work.rj_code }}</span>
        <FavoriteStar :rj="work.rj_code" inline />
      </div>
      <!-- 类型标签叠加在封面上 -->
      <div v-if="work.tags.length" class="cover-tags">
        <span
          v-for="t in work.tags"
          :key="'t' + t.name + t.category"
          class="cover-tag"
          :class="{ 'tag-custom': t.category === CUSTOM_TAG }"
          @click.stop="emit('select-tag', t.name)"
          >{{ t.name }}</span
        >
      </div>
    </div>
    <!-- 销量火焰：贴在卡片右上角边框上（仅图片模式） -->
    <div
      v-if="flames && imageOnly && !isHistory"
      class="sales-flames"
      title="销量热度"
      aria-label="销量热度"
    >
      <template v-if="flames.kind === 'rainbow'">
        <svg class="flame flame-big" viewBox="0 0 24 24" aria-hidden="true">
          <defs>
            <linearGradient :id="gradientId" x1="0" y1="1" x2="1" y2="0">
              <stop offset="0%" stop-color="#f05a4b" />
              <stop offset="28%" stop-color="#f2c14e" />
              <stop offset="52%" stop-color="#7bd88f" />
              <stop offset="76%" stop-color="#6ea8fe" />
              <stop offset="100%" stop-color="#a78bfa" />
            </linearGradient>
          </defs>
          <path :fill="`url(#${gradientId})`" :d="FLAME_PATH" />
          <path
            class="flame-inner"
            fill="#ffffff"
            :transform="FLAME_INNER_TRANSFORM"
            :d="FLAME_PATH"
          />
        </svg>
      </template>
      <template v-else>
        <svg
          v-for="i in flames.count"
          :key="i"
          class="flame"
          :class="`flame-${flames.kind}`"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path fill="currentColor" :d="FLAME_PATH" />
          <path
            class="flame-inner"
            fill="#ffffff"
            :transform="FLAME_INNER_TRANSFORM"
            :d="FLAME_PATH"
          />
        </svg>
      </template>
    </div>
    <div class="meta">
      <!-- 图片模式下的历史卡片：只留一行「播放时间 播放时长」，不显示任何字段名 -->
      <div v-if="isHistory && imageOnly" class="history-compact">
        {{ history?.shortTimeLabel }} {{ history?.durationLabel }}
      </div>
      <template v-else>
        <div class="title" :title="work.title">{{ work.title || work.rj_code }}</div>
        <div
          class="row"
          :class="{ 'row-click': !isHistory }"
          v-if="work.series"
          @click="onSeriesClick"
        >
          <span class="label">系列</span>
          <span class="value">{{ work.series }}</span>
        </div>
        <template v-if="isHistory">
          <div class="row">
            <span class="label">播放时间</span>
            <span class="value">{{ history?.timeLabel }}</span>
          </div>
          <div class="row">
            <span class="label">播放时长</span>
            <span class="value">{{ history?.durationLabel }}</span>
          </div>
        </template>
        <template v-else>
          <div
            class="row row-click"
            v-if="work.circle"
            @click.stop="emit('select-circle', work.circle)"
          >
            <span class="label">社团</span>
            <span class="value">{{ work.circle }}</span>
          </div>
          <div class="row" v-if="work.sales_count != null">
            <span class="label">销量</span>
            <span class="value">{{ work.sales_count.toLocaleString() }}</span>
          </div>
          <div class="row" v-if="work.play_count > 0">
            <span class="label">播放</span>
            <span class="value">{{ work.play_count }}</span>
          </div>
        </template>
        <div class="chips" v-if="work.actors.length">
          <span
            v-for="a in work.actors.slice(0, 4)"
            :key="'a' + a"
            class="chip chip-actor"
            @click.stop="emit('select-actor', a)"
            >{{ a }}</span
          >
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { authedUrl } from '../api'
import { CUSTOM_TAG } from '../api/types'
import type { Work } from '../api/types'
import { useViewMode } from '../composables/useViewMode'
import FavoriteStar from './FavoriteStar.vue'

const props = defineProps<{
  work: Work
  /** 播放历史卡片：用「播放时间 / 播放时长」替换社团 / 销量等作品字段 */
  history?: { timeLabel: string; shortTimeLabel: string; durationLabel: string }
}>()
const emit = defineEmits<{
  (e: 'select-circle', name: string): void
  (e: 'select-series', name: string): void
  (e: 'select-actor', name: string): void
  (e: 'select-tag', name: string): void
}>()

const router = useRouter()
const { imageOnly } = useViewMode()
const isHistory = computed(() => !!props.history)

const FLAME_PATH =
  'M12 2c1.2 4.2-2.8 5.4-2.8 9.2a2.8 2.8 0 0 0 5.6 0c0-1.6-1-2.7-1-4.2 2.2 1.1 4.2 3.7 4.2 7a6 6 0 0 1-12 0C6 9.4 9 6.4 12 2Z'
const FLAME_INNER_TRANSFORM = 'translate(12 19) scale(0.45) translate(-12 -19)'

/**
 * 销量火焰：
 * ≤1000 一朵灰色；1000-2999 一朵黄色；
 * 3000-5999 两朵黄色；6000-9999 三朵黄色；
 * 10000-12999 一朵红色；之后每 3000 追加一朵，最多 3 朵；
 * ≥19999 一朵大的彩色火焰。
 */
const gradientId = computed(() => `flame-grad-${props.work.id}`)
const flames = computed(() => {
  const n = props.work.sales_count
  if (n == null) return null
  if (n <= 1000) return { kind: 'gray', count: 1 }
  if (n < 3000) return { kind: 'yellow', count: 1 }
  if (n < 6000) return { kind: 'yellow', count: 2 }
  if (n < 10000) return { kind: 'yellow', count: 3 }
  if (n >= 19999) return { kind: 'rainbow', count: 1 }
  return { kind: 'red', count: Math.min(3, 1 + Math.floor((n - 10000) / 3000)) }
})

function go() {
  router.push({ name: 'player', params: { rj: props.work.rj_code } })
}
/** 历史卡片里系列不承担筛选：不拦截点击，让事件冒泡到卡片直接打开作品 */
function onSeriesClick(e: MouseEvent) {
  if (isHistory.value) return
  e.stopPropagation()
  emit('select-series', props.work.series)
}
</script>

<style scoped>
.work-card {
  background: var(--panel);
  border-radius: 10px;
  /* 火焰要压在卡片上边框外侧，所以不能整卡裁剪；圆角交给封面 / 信息区各自处理 */
  position: relative;
  /* 悬停上浮用 top 位移（见下方 transition 注释），给个显式初值才能过渡 */
  top: 0;
  overflow: visible;
  /* overflow 变成 visible 后，flex 项默认会按内容最小宽度撑开；这里强制以固定宽度为准 */
  min-width: 0;
  cursor: pointer;
  /*
   * 悬停上浮用 top 而不是 transform：卡片信息区在「壁纸窗口」模式下用
   * background-attachment: fixed 取景，祖先一旦有 transform 就会把 fixed 背景的
   * 包含块从视口换成卡片本身，整块背景立刻错位。relative + top 只移动盒子、
   * 不建立包含块，窗口图仍然固定在壁纸上。
   */
  transition: top var(--anim-duration), box-shadow var(--anim-duration);
  display: flex;
  flex-direction: column;
  /*
   * 卡片不做亚克力磨砂，只用半透明面板底（--panel）透出壁纸，即普通透明效果：
   * 信息区也不再挂 backdrop-filter。卡片数量多，逐层模糊会多出大量合成层，且与
   * overflow + border-radius 叠加时曾出现过「没有圆角 / 封面图不显示」的残影。
   */
}
.work-card:hover {
  top: -2px;
  /*
   * 悬停描边用外扩 box-shadow 而不是 border：border 会占 1px 盒内空间，
   * 悬停时封面与信息区会往外跳 1px；box-shadow 只画在盒外，不参与布局。
   */
  box-shadow: 0 0 0 1px var(--accent);
}
.cover {
  aspect-ratio: 1 / 1;
  background: #0d0f12;
  overflow: hidden;
  position: relative;
  border-radius: 10px 10px 0 0;
}
.cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.cover-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--muted);
  font-size: 14px;
}
/*
 * RJ 号 + 收藏星胶囊：压在封面左上角。
 * 底色 = 纯黑，RJ 号与星标统一白色（黑底白字与封面颜色无关，任何封面上都清晰）；
 * 卡片上的标签本来就不参与标签级模糊，胶囊保持一致，不再引入合成层。
 */
.card-badge {
  position: absolute;
  top: 6px;
  left: 6px;
  z-index: 3;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  max-width: calc(100% - 12px);
  padding: 1px 4px 1px 8px;
  border: none;
  border-radius: 999px;
  background: #000000;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.45);
  user-select: none;
}
.badge-rj {
  font-size: 11px;
  line-height: 1;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.2px;
  color: #ffffff;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/*
 * 销量火焰：贴在卡片右上角边框上，仅图片模式显示。
 * 上半截在卡片外、下半截压住封面，不做任何动画。
 */
.sales-flames {
  position: absolute;
  /* 向上偏移 2/3：火焰 2/3 在卡片外、1/3 压在封面上，边框处更醒目 */
  top: 0;
  right: 10px;
  transform: translateY(-66.6667%);
  display: flex;
  align-items: center;
  gap: 2px;
  z-index: 2;
  pointer-events: none;
  user-select: none;
  filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.55));
}
.flame {
  width: 15px;
  height: 15px;
  display: block;
  flex-shrink: 0;
  overflow: visible;
}
.flame-big {
  width: 24px;
  height: 24px;
}
.flame-gray {
  color: #9aa3b0;
}
.flame-yellow {
  color: #f2c14e;
}
.flame-red {
  color: #f05a4b;
}
.flame-inner {
  opacity: 0.5;
}
.cover-tags {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 14px 6px 6px;
  background: linear-gradient(180deg, transparent, rgba(0, 0, 0, 0.72));
}
.cover-tag {
  font-size: 11px;
  line-height: 1;
  padding: 3px 9px;
  border-radius: 999px;
  /* 与详情页保持一致的「类型标签」配色（可在设置里改） */
  background: var(--tag-genre-bg);
  color: var(--tag-genre-fg);
  cursor: pointer;
  transition: all var(--anim-duration);
}
.cover-tag:hover {
  background: var(--accent);
  color: var(--accent-fg);
}
/* 自定义标签（category === 'custom'）：与原生标签颜色区分 */
.cover-tag.tag-custom {
  background: rgba(29, 58, 51, 0.9);
  color: #8ee0c0;
  border: 1px solid #2a5a4d;
}
.cover-tag.tag-custom:hover {
  background: var(--accent);
  color: var(--accent-fg);
}
.meta {
  padding: 10px 12px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  border-radius: 0 0 10px 10px;
  /* 卡片下半部分底色：由主题色决定 */
  background: var(--card-meta-bg);
  /*
   * 这一层不再挂亚克力磨砂（见 App.vue 的说明），只有半透明底色，壁纸直接透出。
   */
  /*
   * 网格里同一行的卡片会被拉成等高，而内容少的卡片信息区本来会矮一截，
   * 导致卡片底部露出一条没有底色的区域（看起来「颜色没充满」）。
   * flex-grow 让信息区吃掉剩余高度，底色就铺满整张卡片了。
   */
  flex-grow: 1;
  /*
   * 图片模式切换时需要收起这一块，用 max-height + opacity 做过渡；
   * 600px 上限远大于实际内容高度（标题 2 行 + 数据行 + 4 个声优标签），不会截断。
   */
  max-height: 600px;
  overflow: hidden;
  transition: max-height var(--anim-duration) ease, opacity var(--anim-duration) ease, padding var(--anim-duration) ease;
}
.title {
  font-size: 15px;
  font-weight: 600;
  line-height: 1.35;
  /* 正文色按卡片实际底色取反（见 useAppearance 的 --card-fg），深色底时与 --text 一致 */
  color: var(--card-fg);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.row {
  display: flex;
  gap: 8px;
  font-size: 13px;
}
.label {
  color: var(--card-muted);
  flex-shrink: 0;
}
.value {
  color: var(--card-fg);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.row-click {
  cursor: pointer;
}
.row-click:hover .value {
  color: var(--accent);
}
/* 图片模式下的历史卡片：封面下只保留这一行 */
.history-compact {
  font-size: 13px;
  line-height: 1.3;
  color: var(--card-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.chip {
  font-size: 12px;
  padding: 3px 10px;
  border-radius: 999px;
  /* 控件底色（透明度可在设置里改） */
  background: var(--control-bg);
  color: #c3cbd7;
  cursor: pointer;
  transition: background var(--anim-duration);
}
.chip:hover {
  background: var(--accent);
  color: var(--accent-fg);
}
/* 与详情页保持一致的「声优标签」配色（可在设置里改） */
.chip-actor {
  background: var(--tag-actor-bg);
  color: var(--tag-actor-fg);
}
</style>
