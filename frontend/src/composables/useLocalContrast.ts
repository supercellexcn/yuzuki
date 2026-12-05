import type { Directive } from 'vue'

/**
 * 局部背景对比度：给「直接压在壁纸上的内容」按**它自己覆盖的那块像素**决定文字取黑还是白。
 *
 * 为什么不用全图平均：一张图平均可能是深的，但标题所在的那一块是亮的（或反过来），
 * 平均色会给出相反结论 —— 白字压在亮部上就是「一片白」。WCAG 的 F83 也要求检查
 * 「文字背后、最接近文字颜色的那部分图像」。
 *
 * 做法：壁纸加载后缩成 64×36 的亮度网格（一次，缓存），元素登记后在
 * scroll / resize / 壁纸或面板设置变化时，把元素矩形映射回图片坐标取格子，
 * 用「最亮格」对白字、「最暗格」对黑字算对比度，谁高用谁（最坏情况优先）。
 *
 * 输出的 CSS 变量（都写在元素自身内联样式上，子树继承）：
 *   --panel-fg / --panel-muted / --control-fg / --control-muted / --panel-line
 * 这些正是全站按钮、输入框、表格、分页读取的变量，所以一处登记，整块区域自动取反。
 */

type RGB = [number, number, number]
type Mode = 'page' | 'surface' | 'top'

const GRID_W = 64
const GRID_H = 36
/** 壁纸层外扩的 48px（见 App.vue body::before） */
const WALLPAPER_BLEED = 48
const FG_DARK: RGB = [11, 14, 18]

interface LumaGrid {
  url: string
  cells: Float32Array // 每格相对亮度 0..1
  rgbs: Uint8ClampedArray // 每格 RGB，3 字节
  w: number // 图片原始宽
  h: number
}

const cache = new Map<string, LumaGrid>()
const entries = new Map<HTMLElement, Mode>()
let active: LumaGrid | null = null
let activeUrl = ''
let loadingUrl = ''
let raf = 0
let started = false
let styleObserver: MutationObserver | null = null

function srgbToLinear(c: number): number {
  const v = c / 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}

function relLuma(r: number, g: number, b: number): number {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b)
}

function contrast(l1: number, l2: number): number {
  const hi = Math.max(l1, l2)
  const lo = Math.min(l1, l2)
  return (hi + 0.05) / (lo + 0.05)
}

function readVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

function wallpaperUrl(): string {
  const raw = readVar('--wallpaper-image')
  if (!raw || raw === 'none') return ''
  const m = raw.match(/url\(["']?(.*?)["']?\)/)
  return m ? m[1] : ''
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

/** 把壁纸压成亮度网格（一次，按 URL 缓存） */
function loadGrid(url: string): Promise<LumaGrid | null> {
  if (cache.has(url)) {
    active = cache.get(url) || null
    activeUrl = url
    return Promise.resolve(active)
  }
  if (loadingUrl === url) return Promise.resolve(active)
  loadingUrl = url
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      loadingUrl = ''
      const canvas = document.createElement('canvas')
      canvas.width = GRID_W
      canvas.height = GRID_H
      const ctx = canvas.getContext('2d')
      if (!ctx) return resolve(null)
      try {
        ctx.drawImage(img, 0, 0, GRID_W, GRID_H)
        const data = ctx.getImageData(0, 0, GRID_W, GRID_H).data
        const cells = new Float32Array(GRID_W * GRID_H)
        const rgbs = new Uint8ClampedArray(GRID_W * GRID_H * 3)
        for (let i = 0; i < GRID_W * GRID_H; i++) {
          const r = data[i * 4]
          const g = data[i * 4 + 1]
          const b = data[i * 4 + 2]
          cells[i] = relLuma(r, g, b)
          rgbs[i * 3] = r
          rgbs[i * 3 + 1] = g
          rgbs[i * 3 + 2] = b
        }
        const grid: LumaGrid = { url, cells, rgbs, w: img.naturalWidth || GRID_W, h: img.naturalHeight || GRID_H }
        cache.set(url, grid)
        active = grid
        activeUrl = url
        resolve(grid)
      } catch {
        resolve(null)
      }
    }
    img.onerror = () => {
      loadingUrl = ''
      resolve(null)
    }
    img.src = url
  })
}

interface Stats {
  minL: number
  maxL: number
  avgRgb: RGB
}

/**
 * 取元素矩形覆盖区域的亮度极值与平均色。
 * overlay 用于面板类元素：把元素自身背景色（含 alpha）叠到壁纸上再评估。
 */
function statsFor(
  rect: { left: number; right: number; top: number; bottom: number },
  overlay: { rgb: RGB; alpha: number } | null,
  box: { w: number; h: number }
): Stats | null {
  const g = active
  if (!g) return null
  const boxW = box.w
  const boxH = box.h
  const scale = Math.max(boxW / g.w, boxH / g.h)
  const offX = -WALLPAPER_BLEED + (boxW - g.w * scale) / 2
  const offY = -WALLPAPER_BLEED + (boxH - g.h * scale) / 2

  // 视口坐标 → 图片像素坐标 → 网格下标
  const toCell = (vx: number, vy: number): [number, number] => [
    clamp(Math.floor((((vx - offX) / scale) / g.w) * GRID_W), 0, GRID_W - 1),
    clamp(Math.floor((((vy - offY) / scale) / g.h) * GRID_H), 0, GRID_H - 1),
  ]
  const [cx0] = toCell(rect.left, rect.top)
  const [cx1] = toCell(rect.right - 1, rect.bottom - 1)
  const [, cy0] = toCell(rect.left, rect.top)
  const [, cy1] = toCell(rect.right - 1, rect.bottom - 1)

  let minL = 1
  let maxL = 0
  let sr = 0
  let sg = 0
  let sb = 0
  let n = 0
  for (let y = cy0; y <= cy1; y++) {
    for (let x = cx0; x <= cx1; x++) {
      const idx = y * GRID_W + x
      const r = g.rgbs[idx * 3]
      const gg = g.rgbs[idx * 3 + 1]
      const b = g.rgbs[idx * 3 + 2]
      let l = g.cells[idx]
      let rr = r
      let rg = gg
      let rb = b
      if (overlay) {
        rr = overlay.rgb[0] * overlay.alpha + r * (1 - overlay.alpha)
        rg = overlay.rgb[1] * overlay.alpha + gg * (1 - overlay.alpha)
        rb = overlay.rgb[2] * overlay.alpha + b * (1 - overlay.alpha)
        l = relLuma(rr, rg, rb)
      }
      if (l < minL) minL = l
      if (l > maxL) maxL = l
      sr += rr
      sg += rg
      sb += rb
      n++
    }
  }
  if (!n) return null
  return { minL, maxL, avgRgb: [Math.round(sr / n), Math.round(sg / n), Math.round(sb / n)] }
}

/** 单色上取对比度更高的黑 / 白 */
function fgOnColor(rgb: RGB): string {
  const l = relLuma(rgb[0], rgb[1], rgb[2])
  return contrast(1, l) >= contrast(relLuma(FG_DARK[0], FG_DARK[1], FG_DARK[2]), l) ? '#ffffff' : '#0b0e12'
}

function withAlpha(hex: string, alpha: number): string {
  const h = hex.replace('#', '')
  const r = parseInt(h.slice(0, 2), 16)
  const g = parseInt(h.slice(2, 4), 16)
  const b = parseInt(h.slice(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

function parseBg(style: CSSStyleDeclaration): { rgb: RGB; alpha: number } | null {
  const m = style.backgroundColor.match(/rgba?\(([^)]+)\)/)
  if (!m) return null
  const parts = m[1].split(',').map((v) => parseFloat(v.trim()))
  if (parts.length < 3) return null
  const alpha = parts.length > 3 ? parts[3] : 1
  if (!(alpha > 0.01)) return null
  return { rgb: [parts[0], parts[1], parts[2]], alpha }
}

function computeVars(el: HTMLElement, mode: Mode, box: { w: number; h: number }): Record<string, string> | null {
  if (!active || !el.isConnected) return null
  const full = el.getBoundingClientRect()
  if (full.width < 1 || full.height < 1) return null
  // top 模式只看元素顶部的一条带（例如 Tab 栏：容器很高，但文字只在最上面 48px）
  const rect =
    mode === 'top'
      ? { left: full.left, right: full.right, top: full.top, bottom: Math.min(full.bottom, full.top + 48) }
      : { left: full.left, right: full.right, top: full.top, bottom: full.bottom }
  const overlay = mode === 'surface' ? parseBg(getComputedStyle(el)) : null
  const st = statsFor(rect, overlay, box)
  if (!st) return null

  // 最坏情况优先：白字看最亮格，黑字看最暗格，谁更稳用谁
  const whiteC = contrast(1, st.maxL)
  const blackC = contrast(relLuma(FG_DARK[0], FG_DARK[1], FG_DARK[2]), st.minL)
  const fg = whiteC >= blackC ? '#ffffff' : '#0b0e12'

  const controlAlpha = clamp(parseFloat(readVar('--control-alpha')) || 0.7, 0.05, 1)
  const controlFg = fgOnColor([
    st.avgRgb[0] * (1 - controlAlpha) + 255 * controlAlpha,
    st.avgRgb[1] * (1 - controlAlpha) + 255 * controlAlpha,
    st.avgRgb[2] * (1 - controlAlpha) + 255 * controlAlpha,
  ])

  return {
    // 控件 / 表格 / 按钮 / 输入框读的变量
    '--panel-fg': fg,
    '--panel-muted': withAlpha(fg, 0.62),
    '--panel-line': withAlpha(fg, 0.2),
    '--control-fg': controlFg,
    '--control-muted': withAlpha(controlFg, 0.55),
    // 正文 / 次要文字：让卡片里的 label、说明、hint 也跟着这块底色走
    '--text': fg,
    '--muted': withAlpha(fg, 0.62),
  }
}

let boxCache = { w: 0, h: 0 }

/**
 * 上一次写进元素内联样式的变量值。
 * 滚动每帧都会重算一遍，但大部分时候结果完全没变 —— 直接 setProperty 会让该元素
 * 及其整棵子树重新计算样式（管理页表格几百个单元格就是被这一下拖卡的），
 * 所以值一样就跳过写入。
 */
const lastWritten = new WeakMap<HTMLElement, Record<string, string>>()

function readBox(): { w: number; h: number } {
  const w = parseFloat(readVar('--wallpaper-w')) || window.innerWidth + WALLPAPER_BLEED * 2
  const h = parseFloat(readVar('--wallpaper-h')) || window.innerHeight + WALLPAPER_BLEED * 2
  return { w, h }
}

function schedule(): void {
  if (raf) return
  raf = requestAnimationFrame(() => {
    raf = 0
    if (!active) return
    boxCache = readBox()
    // 先读后写：一次性算完所有元素再落样式，避免读写交错触发多次重排
    const batch: Array<[HTMLElement, Record<string, string>]> = []
    for (const [el, mode] of entries) {
      const vars = computeVars(el, mode, boxCache)
      if (vars) batch.push([el, vars])
    }
    for (const [el, vars] of batch) {
      const prev = lastWritten.get(el)
      if (prev) {
        let changed = false
        for (const k in vars) {
          if (prev[k] !== vars[k]) {
            el.style.setProperty(k, vars[k])
            prev[k] = vars[k]
            changed = true
          }
        }
        if (changed) lastWritten.set(el, prev)
      } else {
        for (const k in vars) el.style.setProperty(k, vars[k])
        lastWritten.set(el, { ...vars })
      }
    }
  })
}

function ensureGrid(): void {
  const url = wallpaperUrl()
  if (!url) {
    active = null
    activeUrl = ''
    return
  }
  if (url === activeUrl && active) return
  void loadGrid(url).then(() => schedule())
}

function ensureStarted(): void {
  if (started) return
  started = true
  window.addEventListener('scroll', schedule, { passive: true, capture: true })
  window.addEventListener('resize', () => {
    ensureGrid()
    schedule()
  })
  // 壁纸 / 面板不透明度变化都会重写 <html> 的内联变量，盯住它做一次重算
  styleObserver = new MutationObserver(() => {
    ensureGrid()
    schedule()
  })
  styleObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] })
}

export function registerContrast(el: HTMLElement, mode: Mode): void {
  ensureStarted()
  entries.set(el, mode)
  ensureGrid()
  schedule()
}

export function unregisterContrast(el: HTMLElement): void {
  entries.delete(el)
}

/** 尺寸/布局变化后手动触发一次（指令的 updated 钩子会调） */
export function refreshContrast(): void {
  ensureGrid()
  schedule()
}

/**
 * 用法：
 *   v-contrast              直接压在壁纸上的容器（按壁纸像素取反）
 *   v-contrast.surface      自带半透明面板底的容器（壁纸 ∘ 自身底色 后取反）
 *   v-contrast.top          只看元素顶部 48px 的带（Tab 栏 / 很高的容器）
 */
export const vContrast: Directive<HTMLElement, unknown> = {
  mounted(el, binding) {
    const mode: Mode = binding.modifiers.surface ? 'surface' : binding.modifiers.top ? 'top' : 'page'
    registerContrast(el, mode)
  },
  updated(el) {
    refreshContrast()
  },
  unmounted(el) {
    unregisterContrast(el)
  },
}
