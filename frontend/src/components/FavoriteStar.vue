<template>
  <button
    type="button"
    class="fav-star"
    :class="{ active: faved, inline }"
    :title="faved ? '取消收藏' : '收藏'"
    @click.stop="toggle"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path :d="STAR_PATH" />
    </svg>
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useFavoritesStore } from '../stores/favorites'
import { useFavorite } from '../composables/useFavorite'

const props = withDefaults(
  defineProps<{
    rj: string
    /** 内联变体：不绝对定位、不投影，供作品卡片的「RJ 号 + 星」胶囊使用 */
    inline?: boolean
  }>(),
  { inline: false }
)
const favorites = useFavoritesStore()
const { fav } = useFavorite()

/** 五角星路径与侧边栏星标一致 */
const STAR_PATH =
  'M12 2l3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.77 5.82 21 7 14.14 2 9.27l6.91-1.01L12 2z'

const faved = computed(() => favorites.isFav('work', props.rj))

function toggle() {
  void fav('work', props.rj)
}
</script>

<style scoped>
.fav-star {
  position: absolute;
  top: 6px;
  left: 6px;
  z-index: 3;
  width: 30px;
  height: 30px;
  padding: 0;
  border: none;
  background: transparent;
  color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  filter: drop-shadow(0 1px 3px rgba(0, 0, 0, 0.8));
  transition: color var(--anim-duration), transform var(--anim-duration);
  -webkit-tap-highlight-color: transparent;
}
.fav-star svg {
  width: 22px;
  height: 22px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linejoin: round;
}
.fav-star.active {
  color: var(--accent);
}
.fav-star.active svg {
  fill: currentColor;
}
.fav-star:hover {
  transform: scale(1.1);
}
/* 内联变体：占位交给外层胶囊，星只保留按钮热区；胶囊是主题色底，星为黑色 */
.fav-star.inline {
  position: static;
  top: auto;
  left: auto;
  width: 20px;
  height: 20px;
  margin: -2px 0;
  color: rgba(0, 0, 0, 0.55);
  filter: none;
}
.fav-star.inline svg {
  width: 14px;
  height: 14px;
  stroke-width: 2;
}
/* 已收藏：实心且用主题色；未收藏是 55% 黑描边，靠「空心 / 实心 + 颜色」双重区分 */
.fav-star.inline.active {
  color: var(--accent);
}
</style>
