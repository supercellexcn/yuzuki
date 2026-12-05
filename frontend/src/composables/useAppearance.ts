import { computed, ref, watch } from 'vue'
import { checkWallpaper, getToken, wallpaperUrl } from '../api'
import type { AppSettings, CardSize, WallpaperKind } from '../api/types'
import { useSettingsStore } from '../stores/settings'
import { useIsMobile } from './useIsMobile'

/**
 * 外观系统：把「设置」里的壁纸 / 模糊 / 底色透明度 / 主题配色 / 卡片尺寸落到
 * document.documentElement 的 CSS 变量上，供全局样式（App.vue）与各组件消费。
 *
 * 这些设置是全局共享的（存服务端 settings 表）；移动端与桌面端各有一张壁纸，
 * 按当前视口宽度（useIsMobile）自动取对应那张。
 *
 * 两个要点：
 * 1) 主题色一律以「带 alpha 的 rgba」下发（在 JS 里算好），不用 CSS 的 color-mix ——
 *    兼容性更好，且半透明才能让壁纸透出来。
 * 2) 模糊分三层：壁纸（filter: blur）、面板（backdrop-filter，作用于卡片 / 导航栏 /
 *    侧栏 / 播放栏 / 设置卡片等大色块）、标签（backdrop-filter，独立强度）。
 *    亚克力高光质感只要有强度就启用；backdrop-filter 只在有壁纸时才加，避免纯色
 *    背景上白付合成层代价。主题色统一驱动 hover 框线、播放条、面板底色等；
 *    声优标签与作品类型标签是独立配色 + 独立透明度。
 */

type RGB = [number, number, number]

/** 卡片尺寸 → 网格最小列宽（px）。custom 走 card_width，这里的值仅作类型占位。 */
const CARD_MIN_WIDTH: Record<CardSize, number> = { small: 140, medium: 180, large: 240, custom: 180 }

/** 面板基色（未设主题色时的深灰蓝），主题色会按 PANEL_TINT 比例混进来。 */
const PANEL_BASE: RGB = [27, 30, 36]
const PANEL_TINT = 0.22

/** 标签的内置默认色（设置里留空时用）。 */
const DEFAULT_ACTOR_COLOR = '#7bc86c'
const DEFAULT_TAG_COLOR = '#f2a65a'

/** 标签文字统一用白色（不再按底色亮度自动取深色）。 */
const TAG_FG = '#ffffff'

/** 全局动画时长默认值（秒），与样式表兜底值、后端默认值保持一致。 */
const DEFAULT_ANIM_SECONDS = 0.25

/** 不透明度设置项的默认值（百分比），与样式表兜底值、后端默认值保持一致。 */
const DEFAULT_TAG_OPACITY = 62
const DEFAULT_PANEL_OPACITY = 62
/** 面板 / 标签模糊强度默认值（百分比），与后端默认值保持一致。 */
const DEFAULT_PANEL_BLUR = 40
const DEFAULT_TAG_BLUR = 30
const DEFAULT_FILELIST_OPACITY = 62
const DEFAULT_CONTROL_OPACITY = 70
const CARD_META_ALPHA = 0.26
/** 没有壁纸时，卡片实际透出的底色（与 :root 的 --bg 一致）。 */
const BG_BASE: RGB = [18, 20, 23]

// ---- 模块级共享状态（多个组件调用 useAppearance 时共用同一份）----
const hasWallpaperDesktop = ref(false)
const hasWallpaperMobile = ref(false)
/** 设置页切换「启用 / 停用」时的即时预览（保存前也让界面立刻响应）。 */
const wallpaperEnabledPreview = ref<Partial<Record<WallpaperKind, boolean>>>({})
/** 上传 / 删除壁纸后自增，用于给图片 URL 破缓存 */
const wallpaperVersion = ref(0)
/** 设置页拖动「壁纸模糊」时的即时预览值（保存前就让页面响应） */
const wallpaperBlurPreview = ref<number | null>(null)

let wired = false

/** hex(#rgb/#rrggbb) → 0-255 的 RGB 分量；非法返回 null。 */
function hexToRgb(hex: string): RGB | null {
  const s = hex.trim().replace('#', '')
  const full = s.length === 3 ? s.split('').map((c) => c + c).join('') : s
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ]
}

/** 按比例把 a 向 b 混合。 */
function mixRgb(a: RGB, b: RGB, k: number): RGB {
  return [
    Math.round(a[0] * (1 - k) + b[0] * k),
    Math.round(a[1] * (1 - k) + b[1] * k),
    Math.round(a[2] * (1 - k) + b[2] * k),
  ]
}

function rgbVars(c: RGB): string {
  return `${c[0]}, ${c[1]}, ${c[2]}`
}

function rgba(hex: string, alpha: number): string {
  const c = hexToRgb(hex)
  return c ? `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${alpha})` : ''
}

function rgb(hex: string, toward: RGB, k: number): string {
  const c = hexToRgb(hex)
  if (!c) return ''
  const m = mixRgb(c, toward, k)
  return `rgb(${m[0]}, ${m[1]}, ${m[2]})`
}

/** sRGB 分量按 WCAG 规则线性化。 */
function linearChannel(v: number): number {
  const s = v / 255
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
}

/** 相对亮度（WCAG 2.x，0-1）。 */
function luminance(c: RGB): number {
  return 0.2126 * linearChannel(c[0]) + 0.7152 * linearChannel(c[1]) + 0.0722 * linearChannel(c[2])
}

/** 两色的对比度（1:1 ~ 21:1）。 */
function contrastRatio(a: RGB, b: RGB): number {
  const la = luminance(a)
  const lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** 强调色作为前景时的最低对比度（WCAG AA 正文标准）。 */
const MIN_FG_CONTRAST = 4.5
/** 深色 UI 上选深色前景时用的颜色（与 :root 的 --accent-fg 兜底一致）。 */
const FG_DARK: RGB = [11, 14, 18]

/**
 * 在给定底色上选择黑 / 白里对比度更高的前景色。
 * 比「按亮度卡阈值」更可靠：中间调颜色不会两边都看不清。
 */
function foregroundOn(bg: RGB): string {
  return contrastRatio([255, 255, 255], bg) >= contrastRatio(FG_DARK, bg) ? '#ffffff' : '#0b0e12'
}

/**
 * 把主题色变成「可读的强调色」。
 *
 * 主题色不只用来铺底色，还会被当作文字 / 图标 / 边框 / 选中态（--accent）。
 * 用户把它设成黑色、深蓝这类和深色面板几乎一样暗的颜色时，这些地方就会糊成一片。
 * 这里不做固定配色，而是沿原色相逐步向白色混合（相当于把过暗的颜色往反方向提亮），
 * 直到与该颜色自己的选中底色（面板 + 20% 强调色，即 --accent-soft）的对比度
 * 达到 AA 正文标准；原本就够亮的颜色保持不变。
 * 以选中底色为基准是因为侧边栏 / 管理页的选中项正是「强调色文字压在强调色淡底上」，
 * 只对纯面板达标的话，那一层淡底还会再吃掉一点对比度。
 */
function readableAccent(hex: string): RGB | null {
  const c = hexToRgb(hex)
  if (!c) return null
  const onSoft = (color: RGB) => contrastRatio(color, mixRgb(PANEL_BASE, color, 0.2))
  if (onSoft(c) >= MIN_FG_CONTRAST) return c
  for (let k = 0.05; k < 1; k += 0.05) {
    const candidate = mixRgb(c, [255, 255, 255], k)
    if (onSoft(candidate) >= MIN_FG_CONTRAST) return candidate
  }
  return [255, 255, 255]
}

/**
 * 次要文字（字段名 / 辅助说明）在给定底色上的颜色。
 *
 * 以 62% 前景色为起点（深色底上就停在这里，与 --panel-muted 一致），
 * 若小字号达不到 AA 4.5:1 就逐步向正文色靠拢 —— 中间调的底色（浅壁纸 + 半透明面板）
 * 上，固定 62% 的灰字正好落在「看得出是灰的，但几乎读不清」那一档。
 */
function mutedOn(bg: RGB, fgHex: string): string {
  const fg = hexToRgb(fgHex) || FG_DARK
  let k = 0.62
  while (k < 1 && contrastRatio(mixRgb(bg, fg, k), bg) < MIN_FG_CONTRAST) k = Math.min(1, k + 0.04)
  return `rgba(${fg[0]}, ${fg[1]}, ${fg[2]}, ${k.toFixed(2)})`
}

/** RGB → #rrggbb。 */
function toHex(c: RGB): string {
  return '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
}

/** 设置里的百分比 → alpha（0-1）。 */
function pct(v: unknown, fallback: number): number {
  const n = Number(v)
  const p = Number.isFinite(n) ? n : fallback
  return Math.max(0, Math.min(100, p)) / 100
}

/** 标签底色的 alpha：下限 1%（=0 会让标签整个看不见，与后端归一化保持一致）。 */
function tagPct(v: unknown): number {
  return Math.max(0.01, pct(v, DEFAULT_TAG_OPACITY))
}

/** 设置 / 移除一个 CSS 变量；空值表示回落到样式表里的内置默认。 */
function setVar(name: string, value: string): void {
  const root = document.documentElement
  if (value) root.style.setProperty(name, value)
  else root.style.removeProperty(name)
}

// 上一次算出的壁纸尺寸（像素）与见过的最大高度。见 syncWallpaperSize 的说明。
let lastWallpaperW = 0
let maxWallpaperH = 0

/** 壁纸均色缓存：key = 壁纸 URL（含破缓存版号），同一张只采样一次。 */
const wallpaperAvgCache = new Map<string, RGB>()
/** 正在采样的 URL，避免并发 apply 时重复发起请求。 */
const wallpaperAvgPending = new Set<string>()

/**
 * 采样壁纸的均色：把图缩到 1×1 canvas 上取那一个像素（等于全图平均）。
 *
 * 卡片正文要按「实际透出的底色」取反色，而底色是壁纸 ∘ 半透明面板 ∘ 主题色淡叠，
 * 只看面板色会漏掉浅色壁纸把面板整体抬亮的情况（那正是白字糊掉的原因）。
 * 壁纸是同源 URL，canvas 不会被跨域污染；采样完成后再触发一次 apply。
 */
function sampleWallpaperAvg(url: string, onDone: () => void): void {
  if (wallpaperAvgCache.has(url) || wallpaperAvgPending.has(url)) return
  wallpaperAvgPending.add(url)
  const img = new Image()
  img.onload = () => {
    wallpaperAvgPending.delete(url)
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    try {
      ctx.drawImage(img, 0, 0, 1, 1)
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
      wallpaperAvgCache.set(url, [r, g, b])
      onDone()
    } catch {
      // 取不到像素（极少见）就保持兜底深底，行为与没有壁纸时一致
    }
  }
  img.onerror = () => wallpaperAvgPending.delete(url)
  img.src = url
}

/**
 * 用像素给壁纸层定尺寸，而不是用 vh / inset 推导。
 *
 * 移动端弹出软键盘时视口高度会变小：若壁纸高度跟着变，background-size: cover 会重新
 * 取景，看起来就像「壁纸往上跳」。所以这里只在「宽度变了」或「高度变大」时才更新
 * —— 键盘只会让高度变小，这类变化被忽略；旋转屏幕（宽度变化）与地址栏收起（高度变大）
 * 仍会正常更新。用像素也绕开了部分移动浏览器把 vh 当作动态视口的差异。
 */
function syncWallpaperSize(): void {
  if (typeof window === 'undefined') return
  const w = document.documentElement.clientWidth // 不含滚动条，避免把页面撑出横向滚动
  const h = window.innerHeight
  if (w === lastWallpaperW && h <= maxWallpaperH) return
  lastWallpaperW = w
  maxWallpaperH = Math.max(maxWallpaperH, h)
  const root = document.documentElement
  root.style.setProperty('--wallpaper-w', `${lastWallpaperW + 96}px`) // +96 = 外扩一圈的余量
  root.style.setProperty('--wallpaper-h', `${maxWallpaperH + 96}px`)
}

// ---- 作品卡片「壁纸窗口」----
/**
 * 卡片信息区原本挂 backdrop-filter，二十多张卡每帧都要对背后的壁纸重采样。
 * 现在改成「预烘焙 + 视口固定背景」：把「壁纸 ∘ 壁纸模糊 ∘ 面板模糊 ∘ saturate」
 * 一次算成一张与壁纸层完全同取景的图，卡片用 background-attachment: fixed 把它
 * 贴在视口上 —— 卡片就是壁纸上的一个窗口，滚动时只移动窗口本身，不做任何模糊计算。
 *
 * 只在桌面（精确指针）启用：fixed 背景在移动端浏览器的滚动合成表现不稳定，
 * 移动端保留「普通半透明底」即可。
 */
const CARD_WINDOW_MEDIA = '(hover: hover) and (pointer: fine)'
/** 降采样比：模糊本身抹掉细节，缩一半再放大肉眼无差，烘焙成本降到 1/4。 */
const CARD_WINDOW_SCALE = 0.5

let cardWindowBlobUrl = ''
let cardWindowKey = ''
let cardWindowBakeTimer: ReturnType<typeof setTimeout> | undefined
let cardWindowArgs: { url: string; panelBlur: number; wallpaperBlur: number } | null = null

function cardWindowSupported(): boolean {
  return typeof window !== 'undefined' && window.matchMedia(CARD_WINDOW_MEDIA).matches
}

function clearCardWindowImage(): void {
  if (cardWindowBakeTimer) {
    clearTimeout(cardWindowBakeTimer)
    cardWindowBakeTimer = undefined
  }
  cardWindowKey = ''
  cardWindowArgs = null
  if (cardWindowBlobUrl) {
    URL.revokeObjectURL(cardWindowBlobUrl)
    cardWindowBlobUrl = ''
  }
  setVar('--wallpaper-panel-image', '')
  document.documentElement.classList.remove('card-window')
}

/**
 * 烘焙窗口图：取景参数必须与 body::before 完全一致（同尺寸、同 cover、同 -48px 外扩），
 * 否则卡片窗口里的图会和外面错位，滚动时最明显。
 * 模糊半径按「壁纸模糊 ∘ 面板模糊」两次高斯合成一次 sqrt(a²+b²)，比串行烘两次更锐也更省。
 */
function bakeCardWindowImage(url: string, panelBlur: number, wallpaperBlur: number): void {
  const w = lastWallpaperW + 96
  const h = maxWallpaperH + 96
  if (lastWallpaperW <= 0 || maxWallpaperH <= 0) return
  const cw = Math.max(1, Math.round(w * CARD_WINDOW_SCALE))
  const ch = Math.max(1, Math.round(h * CARD_WINDOW_SCALE))
  const img = new Image()
  img.decoding = 'async'
  img.onload = () => {
    const iw = img.naturalWidth || img.width
    const ih = img.naturalHeight || img.height
    if (!iw || !ih) return
    const canvas = document.createElement('canvas')
    canvas.width = cw
    canvas.height = ch
    const ctx = canvas.getContext('2d')
    // 旧 Safari 没有 canvas filter：直接放弃，卡片保持普通透明
    if (!ctx || typeof ctx.filter !== 'string') return
    const radius = Math.sqrt(wallpaperBlur * wallpaperBlur + panelBlur * panelBlur) * CARD_WINDOW_SCALE
    /*
     * 外扩一份 padding 再模糊，最后只裁中心的 cw×ch —— 模糊会采样到画布外的透明区，
     * 不 padding 的话四周会发暗。注意 cover 必须按「可见区」cw/ch 计算，
     * 不能按带 padding 的画布算，否则缩放比和 body::before 的 cover 对不上，窗口会错位。
     */
    const pad = Math.max(2, Math.ceil(radius * 3))
    const big = document.createElement('canvas')
    big.width = cw + pad * 2
    big.height = ch + pad * 2
    const bctx = big.getContext('2d')
    if (!bctx) return
    // 先铺一层页面底色：cover 通常有一边刚好贴边，外扩区域为空，不铺色 jpeg 边角会发黑
    bctx.fillStyle = `rgb(${BG_BASE[0]}, ${BG_BASE[1]}, ${BG_BASE[2]})`
    bctx.fillRect(0, 0, big.width, big.height)
    const cover = Math.max(cw / iw, ch / ih)
    const dw = iw * cover
    const dh = ih * cover
    bctx.filter = radius > 0.05 ? `blur(${radius.toFixed(2)}px) saturate(1.7)` : 'saturate(1.7)'
    bctx.drawImage(img, (big.width - dw) / 2, (big.height - dh) / 2, dw, dh)
    bctx.filter = 'none'
    ctx.drawImage(big, pad, pad, cw, ch, 0, 0, cw, ch)
    canvas.toBlob(
      (blob) => {
        if (!blob) return
        const next = URL.createObjectURL(blob)
        if (cardWindowBlobUrl) URL.revokeObjectURL(cardWindowBlobUrl)
        cardWindowBlobUrl = next
        setVar('--wallpaper-panel-image', `url("${next}")`)
        document.documentElement.classList.add('card-window')
      },
      'image/jpeg',
      0.88
    )
  }
  img.onerror = () => {
    // 壁纸取不到就回退成普通透明
    setVar('--wallpaper-panel-image', '')
    cardWindowBlobUrl = ''
    document.documentElement.classList.remove('card-window')
  }
  img.src = url
}

/** 防抖烘焙：拖动模糊滑杆 / resize 时只在停下后算一次。 */
function scheduleCardWindowBake(): void {
  const args = cardWindowArgs
  if (!args) return
  const key = `${args.url}|${lastWallpaperW}x${maxWallpaperH}|${args.panelBlur}|${args.wallpaperBlur}`
  if (key === cardWindowKey && cardWindowBlobUrl) return
  if (cardWindowBakeTimer) clearTimeout(cardWindowBakeTimer)
  cardWindowBakeTimer = setTimeout(() => {
    cardWindowBakeTimer = undefined
    cardWindowKey = key
    bakeCardWindowImage(args.url, args.panelBlur, args.wallpaperBlur)
  }, 200)
}

export function useAppearance() {
  const settings = useSettingsStore()
  const isMobile = useIsMobile()

  const currentKind = computed<WallpaperKind>(() => (isMobile.value ? 'mobile' : 'desktop'))
  const hasCurrentWallpaper = computed(() =>
    currentKind.value === 'mobile' ? hasWallpaperMobile.value : hasWallpaperDesktop.value
  )
  /** 当前端壁纸是否启用（文件存在但被停用时，不应用到页面）。 */
  const currentWallpaperEnabled = computed(() => {
    const preview = wallpaperEnabledPreview.value[currentKind.value]
    if (preview !== undefined) return preview
    const s = settings.settings
    if (!s) return false
    return currentKind.value === 'mobile'
      ? s.wallpaper_mobile_enabled !== false
      : s.wallpaper_desktop_enabled !== false
  })

  /** 把当前设置应用为 CSS 变量。settings 未加载时为空操作。 */
  function apply(): void {
    const s = settings.settings
    const root = document.documentElement
    if (!s) return

    // ---- 壁纸 ----
    // 先算出壁纸 URL：没有壁纸时面板透出的是页面底色。
    const wallUrl =
      hasCurrentWallpaper.value && currentWallpaperEnabled.value && getToken()
        ? wallpaperUrl(currentKind.value, wallpaperVersion.value || undefined)
        : ''
    root.style.setProperty('--wallpaper-image', wallUrl ? `url("${wallUrl}")` : 'none')

    // ---- 模糊：壁纸 / 面板 / 标签三层独立 ----
    const wallpaperBlur =
      wallpaperBlurPreview.value !== null ? wallpaperBlurPreview.value : s.wallpaper_blur
    root.style.setProperty('--wallpaper-blur', `${Math.round(wallpaperBlur * 0.3)}px`)

    // ---- 底色不透明度：面板 / 文件列表 / 控件 ----
    // 不透明度始终生效：有壁纸时透出壁纸，没有壁纸时透出页面底色。
    // 亚克力毛玻璃同样不依赖壁纸：没有壁纸时，滚动到面板后面的内容也会被模糊。
    const panelBlur = Math.round(
      Math.max(0, Math.min(100, Number.isFinite(Number(s.panel_blur)) ? Number(s.panel_blur) : DEFAULT_PANEL_BLUR)) * 0.2
    )
    const tagBlur = Math.round(
      Math.max(0, Math.min(100, Number.isFinite(Number(s.tag_blur)) ? Number(s.tag_blur) : DEFAULT_TAG_BLUR)) * 0.2
    )
    root.style.setProperty('--panel-blur', `${panelBlur}px`)
    root.style.setProperty('--tag-blur', `${tagBlur}px`)
    root.classList.toggle('has-acrylic', panelBlur > 0)
    root.classList.toggle('has-tag-acrylic', tagBlur > 0)
    setVar('--acrylic-filter', `blur(${panelBlur}px) saturate(1.7)`)
    setVar('--tag-acrylic-filter', `blur(${tagBlur}px) saturate(1.8)`)
    // 不透明度始终生效：有壁纸时透出壁纸，没壁纸时透出页面底色，不能因为没壁纸就把效果整个拿掉
    const panelAlpha = pct(s.panel_opacity, DEFAULT_PANEL_OPACITY)
    root.style.setProperty('--panel-alpha', String(panelAlpha))
    // 侧栏留白多，壁纸容易把空白区染成灰绿色，这里在面板不透明度上再加一档；
    // 模糊不变，只让侧栏底色更实
    root.style.setProperty('--sidebar-alpha', String(Math.min(1, panelAlpha + 0.28)))
    root.style.setProperty(
      '--filelist-alpha',
      String(pct(s.filelist_opacity, DEFAULT_FILELIST_OPACITY))
    )
    const controlAlpha = pct(s.control_opacity, DEFAULT_CONTROL_OPACITY)
    root.style.setProperty('--control-alpha', String(controlAlpha))
    // 输入框等控件的底色走 Element Plus 的统一变量（半透明白）
    setVar('--el-fill-color-blank', `rgba(255, 255, 255, ${controlAlpha})`)

    const width = s.card_size === 'custom' ? s.card_width : CARD_MIN_WIDTH[s.card_size]
    root.style.setProperty('--card-min-width', `${width}px`)
    // 移动端锁定两列：只加一个根类名，由各列表页的 media query 覆盖网格列数，
    // 桌面端与未勾选时的行为完全不变。
    root.classList.toggle('card-force-2col', s.card_mobile_two_col === true)

    // 全局动画时长：所有界面动画/过渡都读这个变量（0 就是关闭动画）。
    // 校验一次，避免设置里存了非法值时整个界面失去过渡。
    const anim = Number(s.animation_duration)
    const animSec = Number.isFinite(anim) ? Math.max(0, Math.min(1, anim)) : DEFAULT_ANIM_SECONDS
    root.style.setProperty('--anim-duration', `${animSec}s`)

    // ---- 主题色：导航栏 + 全站强调色（hover 框线 / 播放条 / 选中态…）----
    const nav = s.theme_color_nav
    const navRgb = nav ? hexToRgb(nav) : null
    const navFg = navRgb ? foregroundOn(navRgb) : ''
    // 顶栏底色仍用用户挑的原始颜色（那是它本身的职责）。
    // 前景色 / 边框 / 选中态用「按对比度处理过」的强调色：
    // 主题色过暗时沿原色相提亮，避免黑底黑字；原本就够亮的颜色不受影响。
    const accentRgb = nav ? readableAccent(nav) : null
    const accent = accentRgb ? toHex(accentRgb) : ''
    const accentFg = accentRgb ? foregroundOn(accentRgb) : ''
    // 顶栏也是一块面板：设了主题色时用「主题色 + 面板透明度」，滑杆始终对顶栏生效
    // （没有壁纸时透出的是页面底色）。
    const topbarAlpha = pct(s.panel_opacity, DEFAULT_PANEL_OPACITY)
    setVar('--accent', accent)
    setVar('--topbar-color', navRgb ? rgba(nav, topbarAlpha) : '')
    setVar('--topbar-fg', navFg)
    // 强调色块（播放键等）上的前景色：按实际强调色的对比度自动取黑 / 白
    setVar('--accent-fg', accentFg)
    // 强调色的淡色叠加（选中态 / 正在播放等底色）也基于处理后的强调色，
    // 否则深色主题色做出来的选中底色在深色面板上几乎看不见。
    setVar('--accent-soft', accentRgb ? rgba(accent, 0.2) : '')
    // 作品卡片「RJ 号」胶囊：底色用主题色，透明度沿用「标签透明度」——
    // 与封面上的类型标签用同一套透明规格，改一处两边一起变。
    setVar('--accent-tag-bg', accentRgb ? rgba(accent, tagPct(s.genre_tag_opacity)) : '')
    // 顶栏上的半透明叠加（hover / 选中 / 头像底 / 描边）
    setVar('--topbar-hover', navFg ? rgba(navFg, 0.18) : '')
    setVar('--topbar-line', navFg ? rgba(navFg, 0.35) : '')
    setVar('--topbar-chip', navFg ? rgba(navFg, 0.22) : '')
    root.classList.toggle('has-nav-color', Boolean(navRgb))

    // 面板底色混入主题色 → 设置界面 / 卡片 / 播放条 / 历史列表不再是纯黑灰
    const panelMix = navRgb ? mixRgb(PANEL_BASE, navRgb, PANEL_TINT) : PANEL_BASE
    root.style.setProperty('--panel-rgb', rgbVars(panelMix))
    // ---- 面板表面色：必须把壁纸算进来 ----
    // 面板是半透明的，实际表面 = 壁纸均色 ∘ 面板色（按面板不透明度）。
    // 只按 panelMix 取反的话，浅色壁纸 + 面板半透明时整块面板其实是亮的，
    // 却仍然选了白字 —— 管理页表头 / 表格就变成「白底白字」，整片看不见。
    // 壁纸均色未采样完时先用兜底深底（与原行为一致），采样完会再走一次 apply 自动纠正。
    const wallBackdrop = wallUrl ? wallpaperAvgCache.get(wallUrl) : BG_BASE
    if (wallUrl && !wallBackdrop) sampleWallpaperAvg(wallUrl, apply)
    const panelSurface = mixRgb(wallBackdrop || BG_BASE, panelMix, panelAlpha)
    const panelFg = foregroundOn(panelSurface)
    setVar('--panel-fg', panelFg)
    // 面板上的次要文字（字段名 / 说明）：同一个前景色降不透明度。
    setVar('--panel-muted', rgba(panelFg, 0.62))
    // 输入框 / 数字框等控件的文字：控件表面 = 面板表面再盖一层半透明白
    // （--el-fill-color-blank 由「控件不透明度」决定）。按这个表面色取反，
    // 深底给浅字、浅底给深字；控件不透明度滑杆拉到哪一档都能读。
    const controlSurface = mixRgb(panelSurface, [255, 255, 255], controlAlpha)
    const controlFg = foregroundOn(controlSurface)
    setVar('--control-fg', controlFg)
    setVar('--control-muted', rgba(controlFg, 0.55))
    // 作品卡片下半部分也由主题色决定
    setVar('--card-meta-bg', navRgb ? rgba(nav, CARD_META_ALPHA) : '')

    // ---- 作品卡片「壁纸窗口」----
    // 顶层色层 = 原来的「面板色 ∘ 主题色淡叠」合成成一层 rgba：烘焙图是不透明的壁纸，
    // 盖上去的颜色必须和旧卡片底色等价，否则整块卡片会偏亮 / 偏色。
    const metaAlpha = navRgb ? CARD_META_ALPHA : 0
    const overlayAlpha = panelAlpha + metaAlpha * (1 - panelAlpha)
    const overlayColor: RGB =
      navRgb && overlayAlpha > 0
        ? [
            Math.round(
              (panelMix[0] * panelAlpha + navRgb[0] * metaAlpha * (1 - panelAlpha)) / overlayAlpha
            ),
            Math.round(
              (panelMix[1] * panelAlpha + navRgb[1] * metaAlpha * (1 - panelAlpha)) / overlayAlpha
            ),
            Math.round(
              (panelMix[2] * panelAlpha + navRgb[2] * metaAlpha * (1 - panelAlpha)) / overlayAlpha
            ),
          ]
        : panelMix
    setVar(
      '--card-window-overlay',
      `rgba(${overlayColor[0]}, ${overlayColor[1]}, ${overlayColor[2]}, ${overlayAlpha.toFixed(3)})`
    )
    // 有壁纸、面板模糊 > 0、面板确实半透明时才启用（面板完全不透明时窗口图会被整块挡住）
    const wallpaperBlurPx = Math.round(wallpaperBlur * 0.3)
    const cardWindowOn =
      cardWindowSupported() && Boolean(wallUrl) && panelBlur > 0 && panelAlpha < 0.999
    if (cardWindowOn) {
      cardWindowArgs = { url: wallUrl, panelBlur, wallpaperBlur: wallpaperBlurPx }
      scheduleCardWindowBake()
    } else {
      clearCardWindowImage()
    }

    // ---- 作品卡片正文取反 ----
    // 卡片表面色 = 面板表面色 ∘ 主题色淡叠（与 --card-meta-bg 同规格）；
    // 拿它和黑 / 白比对比度，谁高分用谁。
    const cardSurface = panelSurface
    const cardMetaSurface = navRgb ? mixRgb(cardSurface, navRgb, CARD_META_ALPHA) : cardSurface
    const cardFg = foregroundOn(cardMetaSurface)
    setVar('--card-fg', cardFg)
    setVar('--card-muted', mutedOn(cardMetaSurface, cardFg))

    // Element Plus 控件的 hover / focus 框线也跟着强调色走（同样用处理后的可读色）
    setVar('--el-color-primary', accent)
    setVar('--el-color-primary-light-3', accentRgb ? rgb(accent, [255, 255, 255], 0.3) : '')
    setVar('--el-color-primary-light-5', accentRgb ? rgb(accent, [255, 255, 255], 0.5) : '')
    setVar('--el-color-primary-light-7', accentRgb ? rgb(accent, [255, 255, 255], 0.7) : '')
    setVar('--el-color-primary-light-8', accentRgb ? rgb(accent, [255, 255, 255], 0.8) : '')
    setVar('--el-color-primary-light-9', accentRgb ? rgb(accent, [255, 255, 255], 0.9) : '')
    setVar('--el-color-primary-dark-2', accentRgb ? rgb(accent, [0, 0, 0], 0.2) : '')

    // ---- 声优 / 类型标签：独立配色 + 各自可调的不透明度 ----
    // 设置留空时也要下发内置默认色（且必须是带 alpha 的 rgba），
    // 否则会回落到样式表里的纯色默认值，标签就完全没有透明效果了。
    const actorColor = s.theme_color_actor || DEFAULT_ACTOR_COLOR
    const tagColor = s.theme_color_tag || DEFAULT_TAG_COLOR
    setVar('--tag-actor-bg', rgba(actorColor, tagPct(s.actor_tag_opacity)))
    setVar('--tag-actor-fg', TAG_FG)
    setVar('--tag-genre-bg', rgba(tagColor, tagPct(s.genre_tag_opacity)))
    setVar('--tag-genre-fg', TAG_FG)
  }

  /**
   * 探测两端壁纸是否存在（HEAD，不下载内容）。
   * 不修改版本号 —— 否则每次进设置页都会换 URL 触发重新下载，页面会闪一下。
   */
  async function refreshWallpapers(): Promise<void> {
    if (!getToken()) return
    const [desktop, mobile] = await Promise.all([
      checkWallpaper('desktop').catch(() => false),
      checkWallpaper('mobile').catch(() => false),
    ])
    hasWallpaperDesktop.value = desktop
    hasWallpaperMobile.value = mobile
    apply()
  }

  /** 上传 / 删除壁纸后调用：换版本号破缓存，并重新探测。 */
  async function bumpWallpaperVersion(): Promise<void> {
    wallpaperVersion.value = Date.now()
    await refreshWallpapers()
  }

  /** 设置页切换壁纸启停时的即时预览（无需等待自动保存）。 */
  function previewWallpaperEnabled(kind: WallpaperKind, enabled: boolean): void {
    wallpaperEnabledPreview.value = { ...wallpaperEnabledPreview.value, [kind]: enabled }
    apply()
  }

  /** 取消未保存的修改 / 离开设置页时，撤掉预览，回到已保存的设置。 */
  function clearWallpaperEnabledPreview(): void {
    wallpaperEnabledPreview.value = {}
    apply()
  }

  /** 设置页拖动「壁纸模糊」时的即时预览（壁纸相关设置要求立即生效）。 */
  function previewWallpaperBlur(value: number): void {
    wallpaperBlurPreview.value = value
    apply()
  }

  /** 撤掉壁纸模糊预览（保存 / 取消 / 离开设置页时调用）。 */
  function clearWallpaperBlurPreview(): void {
    wallpaperBlurPreview.value = null
  }

  if (!wired) {
    wired = true
    let wallpapersChecked = false
    // 壁纸层尺寸：初始化一次，之后只在宽度变化 / 高度变大时更新（键盘导致的变矮会被忽略）
    syncWallpaperSize()
    // 尺寸一变，卡片窗口图的取景就变了，必须重烘（防抖后只在停下时算一次）
    window.addEventListener('resize', () => {
      syncWallpaperSize()
      scheduleCardWindowBake()
    })
    /**
     * 首次拿到设置（且已登录）时探测壁纸。启动时可能还没登录，
     * 这里不早退，等登录后设置加载完成、watcher 再次触发时再补探测。
     */
    const ensureWallpapers = async () => {
      if (wallpapersChecked || !settings.settings || !getToken()) return
      wallpapersChecked = true
      await refreshWallpapers()
    }

    watch([() => settings.settings, isMobile, hasWallpaperDesktop, hasWallpaperMobile], () => {
      apply()
      void ensureWallpapers()
    })
    void (async () => {
      // 已有 token（上次登录记住）时才拉设置，避免启动时无谓的 401 跳登录
      if (!settings.settings && getToken()) await settings.load().catch(() => {})
      apply()
      await ensureWallpapers()
    })()
  }

  return {
    hasCurrentWallpaper,
    currentKind,
    hasWallpaperDesktop,
    hasWallpaperMobile,
    apply,
    refreshWallpapers,
    bumpWallpaperVersion,
    previewWallpaperEnabled,
    clearWallpaperEnabledPreview,
    previewWallpaperBlur,
    clearWallpaperBlurPreview,
  }
}
