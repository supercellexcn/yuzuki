<template>
  <aside class="sidebar" :class="{ collapsed }">
    <!-- 网站图标 + 站名：点击回媒体库首页 -->
    <router-link to="/" class="sidebar-brand" title="返回首页" @click="onNavigate">
      <span class="sidebar-brand-slot"><SiteIcon :size="28" :radius="8" /></span>
      <span class="sidebar-brand-name">Yuzuki</span>
    </router-link>

    <div class="sidebar-scroll">
      <div class="sidebar-group-label">分类</div>
      <FilterMenu
        variant="nav"
        icon="group"
        label="社团"
        :collapsed="collapsed"
        :items="circles"
        :active-values="activeOf('circle')"
        @select="(v) => addCond('circle', v)"
      />
      <FilterMenu
        variant="nav"
        icon="series"
        label="系列"
        :collapsed="collapsed"
        :items="series"
        :active-values="activeOf('series')"
        @select="(v) => addCond('series', v)"
      />
      <FilterMenu
        variant="nav"
        icon="actor"
        label="声优"
        :collapsed="collapsed"
        :items="actors"
        :active-values="activeOf('actor')"
        @select="(v) => addCond('actor', v)"
      />
      <FilterMenu
        variant="nav"
        icon="tag"
        label="标签"
        :collapsed="collapsed"
        :items="tags"
        :active-values="activeOf('tag')"
        @select="(v) => addCond('tag', v)"
      />

      <div class="sidebar-sep" />

      <router-link
        to="/favorites"
        class="sidebar-item"
        :title="collapsed ? '我的收藏' : undefined"
        @click="onNavigate"
      >
        <SidebarIcon name="star" />
        <span class="sidebar-label">我的收藏</span>
      </router-link>
      <router-link
        to="/history"
        class="sidebar-item"
        :title="collapsed ? '最近播放' : undefined"
        @click="onNavigate"
      >
        <SidebarIcon name="history" />
        <span class="sidebar-label">最近播放</span>
      </router-link>

      <div class="sidebar-sep" />

      <!-- 管理功能仅桌面端提供（移动端由路由守卫拦截 /admin） -->
      <router-link
        v-if="!isMobile"
        to="/admin"
        class="sidebar-item"
        :title="collapsed ? '管理功能' : undefined"
        @click="onNavigate"
      >
        <SidebarIcon name="admin" />
        <span class="sidebar-label">管理功能</span>
      </router-link>

      <router-link
        to="/settings"
        class="sidebar-item"
        :title="collapsed ? '设置' : undefined"
        @click="onNavigate"
      >
        <SidebarIcon name="settings" />
        <span class="sidebar-label">设置</span>
      </router-link>
    </div>

    <div class="sidebar-bottom">
      <div class="sidebar-bottom-sep" />

      <div ref="userWrapRef" class="sidebar-user-wrap">
        <button
          ref="userBtnRef"
          type="button"
          class="sidebar-item sidebar-user-btn"
          :class="{ open: menuOpen }"
          :title="collapsed ? auth.user?.username : undefined"
          @click="toggleMenu"
        >
          <span class="avatar">{{ initial }}</span>
          <span class="sidebar-label user-name">{{ auth.user?.username }}</span>
          <SidebarIcon name="chevron" class="user-caret" :class="{ open: menuOpen }" />
        </button>
        <!--
          用户菜单：挂到 body 上。侧栏本身带 backdrop-filter，会形成新的背景根，
          弹层留在侧栏内部时 backdrop-filter 只能模糊到侧栏自己的底色（看起来没有毛玻璃）。
        -->
        <Teleport to="body">
          <Transition name="user-menu">
            <div v-if="menuOpen" ref="userMenuRef" class="sidebar-user-menu" :style="menuStyle">
              <button class="user-menu-item" @click="onCommand('change-password')">修改密码</button>
              <div class="user-menu-divider" />
              <button class="user-menu-item danger" @click="onCommand('logout')">退出登录</button>
            </div>
          </Transition>
        </Teleport>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { getCircles, getSeries, getActors, getTags } from '../api'
import type { CircleCount, SeriesCount, ActorCount, TagCount, FilterCondType } from '../api/types'
import { useLibraryStore } from '../stores/library'
import { useAuthStore } from '../stores/auth'
import { useIsMobile } from '../composables/useIsMobile'
import FilterMenu from './FilterMenu.vue'
import SidebarIcon from './SidebarIcon.vue'
import SiteIcon from './SiteIcon.vue'

const props = defineProps<{ collapsed: boolean }>()
const emit = defineEmits<{ (e: 'navigate'): void }>()

const route = useRoute()
const router = useRouter()
const store = useLibraryStore()
const auth = useAuthStore()
const isMobile = useIsMobile()

const circles = ref<CircleCount[]>([])
const series = ref<SeriesCount[]>([])
const actors = ref<ActorCount[]>([])
const tags = ref<TagCount[]>([])

const initial = computed(() => (auth.user?.username || 'U').slice(0, 1).toUpperCase())

function activeOf(type: FilterCondType): string[] {
  return store.conditions.filter((c) => c.type === type).map((c) => c.value)
}

function addCond(type: FilterCondType, v: string) {
  const ok = store.addCondition(type, v)
  if (!ok) {
    ElMessage.warning('最多 5 个筛选条件')
    return
  }
  // 在其他页面选筛选条件 → 直接回媒体库看结果
  if (route.name !== 'library') router.push({ name: 'library' })
}

// ---- 筛选数据：进媒体库时刷新，保证管理端改名 / 扫描后这里跟着更新 ----
let loading = false
async function loadTaxonomy() {
  if (loading) return
  loading = true
  try {
    const [c, s, a, t] = await Promise.all([getCircles(), getSeries(), getActors(), getTags()])
    circles.value = c
    series.value = s
    actors.value = a
    tags.value = t
  } catch {
    /* 忽略 */
  } finally {
    loading = false
  }
}
onMounted(loadTaxonomy)
watch(
  () => route.name,
  (name) => {
    menuOpen.value = false
    if (name === 'library') void loadTaxonomy()
  }
)

// ---- 用户菜单 ----
const userWrapRef = ref<HTMLElement | null>(null)
const userBtnRef = ref<HTMLElement | null>(null)
const userMenuRef = ref<HTMLElement | null>(null)
const menuOpen = ref(false)
/** 弹层渲染到 body 后没有侧栏做定位父级，按按钮的实际位置用 fixed 摆放 */
const menuStyle = ref<Record<string, string>>({})

function placeMenu() {
  const btn = userBtnRef.value
  if (!btn) return
  const r = btn.getBoundingClientRect()
  if (isMobile.value) {
    menuStyle.value = {
      left: `${r.left}px`,
      width: `${r.width}px`,
      bottom: `${window.innerHeight - r.top + 6}px`,
    }
  } else {
    menuStyle.value = {
      left: `${r.right + 8}px`,
      bottom: `${window.innerHeight - r.bottom}px`,
    }
  }
}

function toggleMenu() {
  if (!menuOpen.value) placeMenu()
  menuOpen.value = !menuOpen.value
}

// 窗口尺寸或侧栏收起状态变化时按钮会移位，直接收起菜单，避免悬浮在错误位置
function closeMenu() {
  menuOpen.value = false
}
watch(() => props.collapsed, closeMenu)

function onGlobalPointerDown(e: PointerEvent) {
  if (!menuOpen.value) return
  const wrap = userWrapRef.value
  const menu = userMenuRef.value
  if (wrap && e.target instanceof Node && wrap.contains(e.target)) return
  if (menu && e.target instanceof Node && menu.contains(e.target)) return
  menuOpen.value = false
}
onMounted(() => {
  window.addEventListener('pointerdown', onGlobalPointerDown, true)
  window.addEventListener('resize', closeMenu)
})
onUnmounted(() => {
  window.removeEventListener('pointerdown', onGlobalPointerDown, true)
  window.removeEventListener('resize', closeMenu)
})

function onNavigate() {
  menuOpen.value = false
  emit('navigate')
}

function onCommand(cmd: string) {
  menuOpen.value = false
  emit('navigate')
  if (cmd === 'change-password') {
    router.push({ name: 'change-password' })
  } else if (cmd === 'logout') {
    auth.logout()
    router.push({ name: 'login' })
  }
}
</script>

<style scoped>
.sidebar {
  width: 220px;
  flex-shrink: 0;
  height: 100vh;
  position: sticky;
  top: 0;
  display: flex;
  flex-direction: column;
  background: var(--sidebar-bg);
  border-right: 1px solid var(--border);
  /* 收起比展开更干脆一点；仍跟随全局「动画时长」设置 */
  transition: width calc(var(--anim-duration) * 0.65) ease, transform var(--anim-duration);
  z-index: 250;
}
.sidebar.collapsed {
  width: 64px;
}
.sidebar-brand {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  /* 左右 10px 与内容区的容器内边距对齐，再加 8px 让图标落进 24px 前导槽位 */
  margin: 0 10px;
  padding: 12px 8px 10px;
  overflow: hidden;
  text-decoration: none;
  -webkit-tap-highlight-color: transparent;
}
/* 槽位固定 24px：与条目图标同一中心线，站名与条目文字左边缘也对齐 */
.sidebar-brand-slot {
  width: 24px;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
}
.sidebar-brand:hover,
.sidebar-brand:focus,
.sidebar-brand:active,
.sidebar-brand:visited {
  text-decoration: none;
  outline: none;
}
.sidebar-brand-name {
  font-size: 17px;
  font-weight: 700;
  color: var(--accent);
  letter-spacing: 0.5px;
  white-space: nowrap;
  transition: opacity calc(var(--anim-duration) * 0.65) ease;
}
.sidebar.collapsed .sidebar-brand-name {
  opacity: 0;
}
.sidebar-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 6px 10px 8px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
/* 滚动条在深色侧栏里太重，细一点 */
.sidebar-scroll::-webkit-scrollbar {
  width: 6px;
}
.sidebar-scroll::-webkit-scrollbar-thumb {
  background: var(--border);
  border-radius: 3px;
}
.sidebar-sep {
  height: 1px;
  margin: 8px 8px;
  background: var(--border);
  flex-shrink: 0;
}
.sidebar.collapsed .sidebar-sep {
  margin: 8px 4px;
}
.sidebar-bottom {
  flex-shrink: 0;
  padding: 8px 10px 10px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
/* 导航组与账户卡之间的分隔：账户是「身份」不是「导航」，这里断一层 */
.sidebar-bottom-sep {
  height: 1px;
  margin: 6px 8px;
  background: var(--border);
  flex-shrink: 0;
}
.sidebar.collapsed .sidebar-bottom-sep {
  margin: 6px 4px;
}
/* 收起态：图标要落在 64px 栏的中心线上（10 + 10 + 3 + 9 = 32） */
.sidebar.collapsed .sidebar-item {
  padding: 0 10px;
}
.sidebar.collapsed .sidebar-brand {
  padding-left: 10px;
}
.sidebar-user-wrap {
  position: relative;
}
/* 头像 26px 比 24px 槽位宽 2px，左右各 -1px 把中心线压回槽位正中 */
.sidebar-user-btn .avatar {
  margin: 0 -1px;
  font-size: 13px;
}
/* 账户行展开箭头：14px 线性 chevron（菜单向上弹出，展开时箭头转向上） */
.sidebar-user-btn .sidebar-icon.user-caret {
  width: 14px;
  height: 14px;
  margin: 0 0 0 auto;
  color: var(--muted);
  flex: none;
  transform: rotate(0deg);
  transition: transform var(--anim-duration) ease, color var(--anim-duration) ease,
    opacity calc(var(--anim-duration) * 0.65) ease;
}
/* 菜单展开时按钮本身也点亮一层，和选中态同一套中性底 */
.sidebar-user-btn.open {
  background: rgba(232, 235, 240, 0.07);
}
.sidebar-user-btn.open .sidebar-icon.user-caret {
  color: var(--text);
  transform: rotate(-90deg);
}
.sidebar.collapsed .sidebar-icon.user-caret {
  opacity: 0;
}
.user-name {
  flex: initial;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 用户菜单从侧边栏右侧弹出（左 → 右），底边与按钮对齐；位置由 placeMenu 实时计算 */
.sidebar-user-menu {
  position: fixed;
  min-width: 140px;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 6px;
  display: flex;
  flex-direction: column;
  z-index: 320;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
  transform-origin: left bottom;
}
/* 用户菜单展开/收起动画：与筛选弹层的淡入观感一致 */
.user-menu-enter-active,
.user-menu-leave-active {
  transition: opacity calc(var(--anim-duration) * 0.8) ease,
    transform calc(var(--anim-duration) * 0.8) ease;
}
.user-menu-enter-from,
.user-menu-leave-to {
  opacity: 0;
  transform: translateX(-6px) scale(0.97);
}
/* 移动端抽屉旁放不下右侧菜单，改为在按钮上方展开 */
@media (max-width: 760px) {
  .sidebar {
    position: fixed;
    top: 0;
    bottom: 0;
    left: 0;
    height: 100vh;
    width: 260px;
    transform: translateX(-100%);
    /* 抽屉盖在页面上，半透明会把背后内容透出来，这里改用不透明面板色 */
    background: rgb(var(--panel-rgb));
  }
  .sidebar-user-menu {
    min-width: 0;
    transform-origin: center bottom;
  }
  .user-menu-enter-from,
  .user-menu-leave-to {
    transform: translateY(6px) scale(0.97);
  }
}
</style>
