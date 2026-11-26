import { Router } from 'express'
import fs from 'node:fs'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { getDb } from '../db/connection.js'
import { refreshWorkFiles } from '../services/workService.js'
import { collectZipEntries, pipeZip } from '../services/zipStream.js'

/**
 * 管理后台「文件操作」：以作品文件夹（RJxxxxx-声优 这级）为根，
 * 支持浏览、改名、移动、复制、下载，并把每次操作写进 file_ops 日志。
 *
 * 所有入参的相对路径都相对作品根目录，用 "/" 分隔；'' 表示根目录本身。
 * 任何解析结果都必须落在根目录之内（逻辑 + realpath 双重校验）。
 */
export const fileOpsRouter = Router()

const OPS = new Set(['rename', 'move', 'copy', 'download'])

const OP_LABELS: Record<string, string> = {
  rename: '改名',
  move: '移动',
  copy: '复制',
  download: '下载',
}

interface WorkRow {
  id: number
  rj_code: string
  folder_path: string
}

class BadRequest extends Error {}

function workOf(rj: string): WorkRow | undefined {
  const db = getDb()
  return db.prepare('SELECT id, rj_code, folder_path FROM works WHERE rj_code = ?').get(rj) as WorkRow | undefined
}

/** 相对路径规范化：统一分隔符、去首尾斜杠；'' 代表根目录。 */
function normalizeRel(v: unknown): string {
  return String(v ?? '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
}

function toAbsRel(rel: string): string {
  return rel ? rel.split('/').filter(Boolean).map((s) => s).join(path.sep) : ''
}

/**
 * 解析相对路径为绝对路径，并确认没有越出作品根目录。
 * realpath 校验能挡住「根目录内的符号链接指向外部」的情况。
 */
function safeResolve(root: string, rel: string): string {
  const rootAbs = path.resolve(root)
  const abs = path.resolve(rootAbs, toAbsRel(rel))
  const inner = path.relative(rootAbs, abs)
  if (inner.startsWith('..') || path.isAbsolute(inner)) throw new BadRequest('路径越界')

  let realRoot: string
  try {
    realRoot = fs.realpathSync(rootAbs)
  } catch {
    throw new BadRequest('作品文件夹不存在（可能已被移动或删除）')
  }
  // 已存在的路径校验自身，不存在的（改名 / 复制目标）校验父目录
  let realTarget = ''
  try {
    realTarget = fs.realpathSync(abs)
  } catch {
    try {
      realTarget = path.join(fs.realpathSync(path.dirname(abs)), path.basename(abs))
    } catch {
      throw new BadRequest('目标目录不存在')
    }
  }
  const r = path.relative(realRoot, realTarget)
  if (r.startsWith('..') || path.isAbsolute(r)) throw new BadRequest('路径越界')
  return abs
}

const ILLEGAL_NAME = /[\\/:*?"<>|\u0000-\u001f]/

/** 校验新名字：不能带路径分隔符、非法字符，也不能是 . / .. */
function sanitizeName(v: unknown): string {
  const name = String(v ?? '').trim()
  if (!name) throw new BadRequest('名称不能为空')
  if (name === '.' || name === '..') throw new BadRequest('名称非法')
  if (ILLEGAL_NAME.test(name)) throw new BadRequest('名称不能包含 \\ / : * ? " < > | 等字符')
  if (/[. ]$/.test(name)) throw new BadRequest('名称不能以空格或点结尾')
  if (name.length > 180) throw new BadRequest('名称过长')
  return name
}

/** 批量改名 / 复制时避免重名：demo → demo (2) → demo (3) */
function uniquePath(dirAbs: string, name: string): string {
  const ext = path.extname(name)
  const base = ext ? name.slice(0, -ext.length) : name
  let candidate = path.join(dirAbs, name)
  let i = 2
  while (fs.existsSync(candidate)) {
    candidate = path.join(dirAbs, `${base} (${i})${ext}`)
    i += 1
    if (i > 999) throw new BadRequest('同名文件过多')
  }
  return candidate
}

function dirSize(abs: string): number {
  let total = 0
  const walk = (dir: string) => {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) walk(full)
      else {
        try {
          total += fs.statSync(full).size
        } catch {
          /* 忽略读不到的文件 */
        }
      }
    }
  }
  walk(abs)
  return total
}

function writeLog(
  db: DatabaseSync,
  work: WorkRow,
  op: string,
  srcRel: string,
  dstRel: string,
  size: number,
  ok: boolean,
  message = ''
): void {
  if (!OPS.has(op)) return
  db.prepare(
    'INSERT INTO file_ops (work_id, rj_code, op, src_rel, dst_rel, size, ok, message) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(work.id, work.rj_code, op, srcRel, dstRel, size, ok ? 1 : 0, message)
}

// GET /api/admin/works/:rj/fs?path= —— 列目录
fileOpsRouter.get('/works/:rj/fs', (req, res) => {
  const work = workOf(String(req.params.rj || '').toUpperCase())
  if (!work) return res.status(404).json({ error: 'work not found' })
  try {
    const root = work.folder_path
    const rel = normalizeRel(req.query.path)
    const abs = safeResolve(root, rel)
    let stat: fs.Stats
    try {
      stat = fs.statSync(abs)
    } catch {
      throw new BadRequest('目录不存在')
    }
    if (!stat.isDirectory()) throw new BadRequest('不是目录')

    const entries = fs
      .readdirSync(abs, { withFileTypes: true })
      .map((e) => {
        const full = path.join(abs, e.name)
        let st: fs.Stats | null = null
        try {
          st = fs.statSync(full)
        } catch {
          st = null
        }
        return {
          name: e.name,
          rel: rel ? `${rel}/${e.name}` : e.name,
          type: e.isDirectory() ? 'dir' : 'file',
          size: e.isDirectory() ? 0 : st?.size || 0,
          mtime: st ? st.mtime.toISOString() : '',
        }
      })
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
        return a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true })
      })

    res.json({ path: rel, root_name: path.basename(root), entries })
  } catch (e) {
    const code = e instanceof BadRequest ? 400 : 500
    res.status(code).json({ error: (e as Error).message })
  }
})

// GET /api/admin/works/:rj/fs/tree?files=1 —— 目录树
// 不带 files 时只含文件夹（给「移动到 / 复制到」选目标）；带 files=1 时含文件与大小 / 时间，
// 供文件操作弹窗一次性拿到整棵树（层级展示，不再一级一级跳）。
fileOpsRouter.get('/works/:rj/fs/tree', (req, res) => {
  const work = workOf(String(req.params.rj || '').toUpperCase())
  if (!work) return res.status(404).json({ error: 'work not found' })
  const root = work.folder_path
  const withFiles = String(req.query.files || '') === '1'
  const walk = (dir: string, rel: string, depth: number): Array<Record<string, unknown>> => {
    if (depth > 16) return []
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return []
    }
    return entries
      .filter((e) => (withFiles ? e.isDirectory() || e.isFile() : e.isDirectory()))
      .sort((a, b) => {
        if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1
        return a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true })
      })
      .map((e) => {
        const childRel = rel ? `${rel}/${e.name}` : e.name
        const full = path.join(dir, e.name)
        if (e.isDirectory()) {
          return { name: e.name, rel: childRel, type: 'dir', children: walk(full, childRel, depth + 1) }
        }
        let st: fs.Stats | null = null
        try {
          st = fs.statSync(full)
        } catch {
          st = null
        }
        return {
          name: e.name,
          rel: childRel,
          type: 'file',
          ext: path.extname(e.name).slice(1).toLowerCase(),
          size: st?.size || 0,
          mtime: st ? st.mtime.toISOString() : '',
          children: [],
        }
      })
  }
  try {
    res.json({ path: '', root_name: path.basename(root), children: walk(root, '', 0) })
  } catch (e) {
    res.status(500).json({ error: (e as Error).message })
  }
})

// GET /api/admin/works/:rj/fs/zip?path=a&path=b —— 打包下载（文件 / 文件夹 / 多选都走这里）
// 浏览器无法直接下载文件夹，只能用压缩包；store 模式边读边写，不引第三方依赖。
fileOpsRouter.get('/works/:rj/fs/zip', async (req, res) => {
  const work = workOf(String(req.params.rj || '').toUpperCase())
  if (!work) return res.status(404).json({ error: 'work not found' })
  const db = getDb()
  const root = work.folder_path
  const raw = req.query.path
  const paths = (Array.isArray(raw) ? raw : raw == null ? [] : [raw])
    .map((p) => normalizeRel(p))
    .filter(Boolean)
  try {
    if (!paths.length) throw new BadRequest('请选择要下载的文件或文件夹')
    if (paths.length > 200) throw new BadRequest('一次最多下载 200 项（可先下载文件夹）')

    const absList: Array<{ rel: string; abs: string; size: number }> = []
    for (const rel of paths) {
      const abs = safeResolve(root, rel)
      let st: fs.Stats
      try {
        st = fs.statSync(abs)
      } catch {
        throw new BadRequest(`路径不存在：${rel}`)
      }
      absList.push({ rel, abs, size: st.isFile() ? st.size : 0 })
    }
    const entries = collectZipEntries(root, paths)
    if (!entries.length) throw new BadRequest('所选内容里没有可下载的文件')

    for (const item of absList) {
      writeLog(db, work, 'download', item.rel, '', item.size, true, `打包下载（${entries.length} 个文件）`)
    }

    const single = paths.length === 1
    const base = single ? path.basename(absList[0].abs) : `${work.rj_code}-选中${paths.length}项`
    const filename = `${base}.zip`
    res.setHeader('Content-Type', 'application/zip')
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="download.zip"; filename*=UTF-8''${encodeURIComponent(filename)}`
    )
    await pipeZip(res, entries)
  } catch (e) {
    if (res.headersSent) {
      res.destroy()
      return
    }
    const code = e instanceof BadRequest ? 400 : 500
    res.status(code).json({ error: (e as Error).message })
  }
})

// POST /api/admin/works/:rj/fs/rename —— { path, name }，path='' 表示改作品文件夹本身
fileOpsRouter.post('/works/:rj/fs/rename', (req, res) => {
  const work = workOf(String(req.params.rj || '').toUpperCase())
  if (!work) return res.status(404).json({ error: 'work not found' })
  const db = getDb()
  const root = work.folder_path
  const rel = normalizeRel(req.body?.path)
  const log = (ok: boolean, message = '', size = 0) =>
    writeLog(db, work, 'rename', rel, rel, size, ok, message)
  try {
    const name = sanitizeName(req.body?.name)
    if (!rel) {
      const oldAbs = path.resolve(root)
      if (!fs.existsSync(oldAbs)) throw new BadRequest('作品文件夹不存在')
      const newAbs = path.join(path.dirname(oldAbs), name)
      if (newAbs === oldAbs) return res.json({ ok: true, path: '', root_name: name })
      if (fs.existsSync(newAbs)) return res.status(409).json({ error: '同级已存在同名文件夹' })
      fs.renameSync(oldAbs, newAbs)
      db.prepare("UPDATE works SET folder_path = ?, folder_sig = '', updated_at = ? WHERE id = ?").run(
        newAbs,
        new Date().toISOString(),
        work.id
      )
      refreshWorkFiles(db, work.id, newAbs)
      log(true, `${path.basename(oldAbs)} → ${name}`)
      return res.json({ ok: true, path: '', root_name: name })
    }

    const abs = safeResolve(root, rel)
    if (!fs.existsSync(abs)) throw new BadRequest('文件或文件夹不存在')
    const newAbs = path.join(path.dirname(abs), name)
    if (newAbs === abs) return res.json({ ok: true, path: rel })
    if (fs.existsSync(newAbs)) return res.status(409).json({ error: '同级已存在同名项' })
    const size = fs.statSync(abs).isFile() ? fs.statSync(abs).size : 0
    fs.renameSync(abs, newAbs)
    refreshWorkFiles(db, work.id, root)
    const parent = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : ''
    const newRel = parent ? `${parent}/${name}` : name
    log(true, `${rel} → ${newRel}`, size)
    res.json({ ok: true, path: newRel })
  } catch (e) {
    const code = e instanceof BadRequest ? 400 : 500
    if (code === 500) log(false, (e as Error).message)
    res.status(code).json({ error: (e as Error).message })
  }
})

// POST /api/admin/works/:rj/fs/move —— { path, target }，target 为目标文件夹（相对根）
fileOpsRouter.post('/works/:rj/fs/move', (req, res) => {
  const work = workOf(String(req.params.rj || '').toUpperCase())
  if (!work) return res.status(404).json({ error: 'work not found' })
  const db = getDb()
  const root = work.folder_path
  const rel = normalizeRel(req.body?.path)
  const target = normalizeRel(req.body?.target)
  const log = (dst: string, size: number, ok: boolean, message = '') =>
    writeLog(db, work, 'move', rel, dst, size, ok, message)
  try {
    if (!rel) throw new BadRequest('作品文件夹本身不能移动')
    const srcAbs = safeResolve(root, rel)
    const targetAbs = safeResolve(root, target)
    if (!fs.existsSync(srcAbs)) throw new BadRequest('源文件不存在')
    if (!fs.existsSync(targetAbs) || !fs.statSync(targetAbs).isDirectory()) throw new BadRequest('目标不是文件夹')
    // 不能把文件夹移动到自己或自己的子目录里
    const inside = path.relative(srcAbs, targetAbs)
    if (!inside.startsWith('..') && !path.isAbsolute(inside)) throw new BadRequest('不能移动到自身或子目录内')

    const destAbs = path.join(targetAbs, path.basename(srcAbs))
    if (destAbs === srcAbs) return res.json({ ok: true, path: rel })
    if (fs.existsSync(destAbs)) return res.status(409).json({ error: '目标文件夹内已存在同名项' })

    const st = fs.statSync(srcAbs)
    const size = st.isFile() ? st.size : 0
    fs.renameSync(srcAbs, destAbs)
    refreshWorkFiles(db, work.id, root)
    const dstRel = target ? `${target}/${path.basename(srcAbs)}` : path.basename(srcAbs)
    log(dstRel, size, true)
    res.json({ ok: true, path: dstRel })
  } catch (e) {
    const code = e instanceof BadRequest ? 400 : 500
    if (code === 500) log(target, 0, false, (e as Error).message)
    res.status(code).json({ error: (e as Error).message })
  }
})

// POST /api/admin/works/:rj/fs/copy —— { path, target }，重名时自动加 (2)(3)
fileOpsRouter.post('/works/:rj/fs/copy', (req, res) => {
  const work = workOf(String(req.params.rj || '').toUpperCase())
  if (!work) return res.status(404).json({ error: 'work not found' })
  const db = getDb()
  const root = work.folder_path
  const rel = normalizeRel(req.body?.path)
  const target = normalizeRel(req.body?.target)
  const log = (dst: string, size: number, ok: boolean, message = '') =>
    writeLog(db, work, 'copy', rel, dst, size, ok, message)
  try {
    if (!rel) throw new BadRequest('作品文件夹本身不能复制')
    const srcAbs = safeResolve(root, rel)
    const targetAbs = safeResolve(root, target)
    if (!fs.existsSync(srcAbs)) throw new BadRequest('源文件不存在')
    if (!fs.existsSync(targetAbs) || !fs.statSync(targetAbs).isDirectory()) throw new BadRequest('目标不是文件夹')
    const inside = path.relative(srcAbs, targetAbs)
    if (!inside.startsWith('..') && !path.isAbsolute(inside)) throw new BadRequest('不能复制到自身或子目录内')

    const st = fs.statSync(srcAbs)
    const destAbs = uniquePath(targetAbs, path.basename(srcAbs))
    const size = st.isFile() ? st.size : dirSize(srcAbs)
    fs.cpSync(srcAbs, destAbs, { recursive: true, preserveTimestamps: true, force: false, errorOnExist: true })
    refreshWorkFiles(db, work.id, root)
    const dstRel = target ? `${target}/${path.basename(destAbs)}` : path.basename(destAbs)
    log(dstRel, size, true)
    res.json({ ok: true, path: dstRel })
  } catch (e) {
    const code = e instanceof BadRequest ? 400 : 500
    if (code === 500) log(target, 0, false, (e as Error).message)
    res.status(code).json({ error: (e as Error).message })
  }
})

// GET /api/admin/works/:rj/fs/download?path= —— 单文件下载（不打包）
fileOpsRouter.get('/works/:rj/fs/download', (req, res) => {
  const work = workOf(String(req.params.rj || '').toUpperCase())
  if (!work) return res.status(404).json({ error: 'work not found' })
  const db = getDb()
  const rel = normalizeRel(req.query.path)
  try {
    if (!rel) throw new BadRequest('请选择要下载的文件')
    const abs = safeResolve(work.folder_path, rel)
    const st = fs.statSync(abs)
    if (!st.isFile()) throw new BadRequest('只能下载文件，文件夹请逐个下载')
    const filename = path.basename(abs)
    writeLog(db, work, 'download', rel, '', st.size, true)
    res.setHeader('Content-Type', 'application/octet-stream')
    res.setHeader('Content-Length', String(st.size))
    // filename* 用 RFC 5987 编码，中文名不会乱码
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${filename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(filename)}`
    )
    const stream = fs.createReadStream(abs)
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end()
      else res.destroy()
    })
    res.on('close', () => stream.destroy())
    stream.pipe(res)
  } catch (e) {
    const code = e instanceof BadRequest ? 400 : 500
    if (code === 500) writeLog(db, work, 'download', rel, '', 0, false, (e as Error).message)
    res.status(code).json({ error: (e as Error).message })
  }
})

/**
 * 作品管理的操作日志：全库范围（不是单个作品），可按 RJ / 操作类型筛选。
 * 日志归属「作品管理」这个功能，每个作品文件夹的操作都汇总在这里。
 */
function logWhere(query: Record<string, unknown>): { sql: string; params: Array<string | number> } {
  const where: string[] = []
  const params: Array<string | number> = []
  const rj = String(query.rj || '').trim().toUpperCase()
  if (rj) {
    where.push('fo.rj_code LIKE ?')
    params.push(`%${rj}%`)
  }
  const op = String(query.op || '').trim()
  if (op && OPS.has(op)) {
    where.push('fo.op = ?')
    params.push(op)
  }
  return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params }
}

// GET /api/admin/file-ops?page=&pageSize=&rj=&op= —— 作品管理操作日志（全库）
fileOpsRouter.get('/file-ops', (req, res) => {
  const db = getDb()
  const page = Math.max(1, Math.floor(Number(req.query.page) || 1))
  const pageSize = Math.max(1, Math.min(500, Math.floor(Number(req.query.pageSize) || 50)))
  const { sql, params } = logWhere(req.query as Record<string, unknown>)
  const total = (
    db.prepare(`SELECT COUNT(*) AS c FROM file_ops fo ${sql}`).get(...params) as { c: number }
  ).c
  const rows = db
    .prepare(
      `SELECT fo.id, fo.rj_code, fo.op, fo.src_rel, fo.dst_rel, fo.size, fo.ok, fo.message, fo.created_at,
              IFNULL(w.folder_path, '') AS folder_path
       FROM file_ops fo LEFT JOIN works w ON w.id = fo.work_id
       ${sql} ORDER BY fo.id DESC LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, (page - 1) * pageSize) as Array<Record<string, unknown>>
  res.json({
    total,
    page,
    pageSize,
    items: rows.map((r) => ({
      id: Number(r.id),
      rj_code: String(r.rj_code || ''),
      folder_path: String(r.folder_path || ''),
      op: String(r.op),
      src_rel: String(r.src_rel || ''),
      dst_rel: String(r.dst_rel || ''),
      size: Number(r.size || 0),
      ok: Number(r.ok) === 1,
      message: String(r.message || ''),
      created_at: String(r.created_at || ''),
    })),
  })
})

// GET /api/admin/file-ops/export?rj=&op= —— 导出操作日志（CSV，Excel 可直接打开）
fileOpsRouter.get('/file-ops/export', (req, res) => {
  const { sql, params } = logWhere(req.query as Record<string, unknown>)
  const rows = getDb()
    .prepare(
      `SELECT fo.rj_code, fo.op, fo.src_rel, fo.dst_rel, fo.size, fo.ok, fo.message, fo.created_at,
              IFNULL(w.folder_path, '') AS folder_path
       FROM file_ops fo LEFT JOIN works w ON w.id = fo.work_id
       ${sql} ORDER BY fo.id ASC`
    )
    .all(...params) as Array<Record<string, unknown>>

  const cell = (v: unknown): string => {
    const s = String(v ?? '')
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const folder = (p: unknown): string => {
    const s = String(p || '')
    const parts = s.split(/[\\/]/).filter(Boolean)
    return parts.length ? parts[parts.length - 1] : ''
  }
  const lines = [
    ['时间', 'RJ', '文件夹', '操作', '源路径', '目标路径', '大小(字节)', '结果', '说明'].join(','),
  ]
  for (const r of rows) {
    lines.push(
      [
        cell(r.created_at),
        cell(r.rj_code),
        cell(folder(r.folder_path)),
        cell(OP_LABELS[String(r.op)] || r.op),
        cell(r.src_rel),
        cell(r.dst_rel),
        cell(r.size),
        cell(Number(r.ok) === 1 ? '成功' : '失败'),
        cell(r.message),
      ].join(',')
    )
  }
  const csv = '\ufeff' + lines.join('\r\n')
  const d = new Date()
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
  res.setHeader('Content-Type', 'text/csv; charset=utf-8')
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="file_ops.csv"; filename*=UTF-8''${encodeURIComponent(`作品管理-操作日志-${stamp}.csv`)}`
  )
  res.send(csv)
})
