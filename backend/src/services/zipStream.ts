import fs from 'node:fs'
import path from 'node:path'
import type { Response } from 'express'

/**
 * 极简 store（不压缩）ZIP 流式打包：不引第三方依赖，边读边写，内存只占单个 chunk。
 *
 * 为什么用 data descriptor：本地文件头里的 CRC / 大小必须写在数据之前，而流的 CRC
 * 只有读完才知道。置 flag bit 3 后在数据之后补一个 data descriptor 即可，浏览器与
 * 常见解压工具都支持（含 macOS 归档工具、Windows 资源管理器、7-Zip）。
 *
 * 限制：单文件与整个包都需 < 4GB（不做 ZIP64）。
 */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32Update(state: number, buf: Buffer): number {
  let c = state
  for (let i = 0; i < buf.length; i++) c = (CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)) >>> 0
  return c
}

function dosDateTime(d: Date): { time: number; date: number } {
  const time = ((d.getHours() << 11) | (d.getMinutes() << 5) | ((d.getSeconds() / 2) | 0)) & 0xffff
  const date = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff
  return { time, date }
}

export interface ZipEntry {
  /** 磁盘绝对路径 */
  abs: string
  /** 压缩包内的路径（'/' 分隔） */
  name: string
}

/** 等待 res 可写，同时处理客户端中断。 */
function write(res: Response, buf: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    if (res.destroyed) return reject(new Error('客户端已断开'))
    const ok = res.write(buf)
    if (ok) return resolve()
    const onDrain = () => {
      cleanup()
      resolve()
    }
    const onClose = () => {
      cleanup()
      reject(new Error('客户端已断开'))
    }
    const cleanup = () => {
      res.off('drain', onDrain)
      res.off('close', onClose)
    }
    res.once('drain', onDrain)
    res.once('close', onClose)
  })
}

function centralHeader(name: Buffer, crc: number, size: number, offset: number, t: number, d: number): Buffer {
  const b = Buffer.alloc(46)
  b.writeUInt32LE(0x02014b50, 0)
  b.writeUInt16LE(20, 4) // version made by
  b.writeUInt16LE(20, 6) // version needed
  b.writeUInt16LE(0x0808, 8) // bit 3 data descriptor + bit 11 UTF-8
  b.writeUInt16LE(0, 10) // store
  b.writeUInt16LE(t, 12)
  b.writeUInt16LE(d, 14)
  b.writeUInt32LE(crc, 16)
  b.writeUInt32LE(size, 20)
  b.writeUInt32LE(size, 24)
  b.writeUInt16LE(name.length, 28)
  b.writeUInt16LE(0, 30)
  b.writeUInt16LE(0, 32)
  b.writeUInt16LE(0, 34)
  b.writeUInt16LE(0, 36)
  b.writeUInt32LE(0, 38)
  b.writeUInt32LE(offset, 42)
  return Buffer.concat([b, name])
}

/** 把 entries 以 store 模式写进 res（res 头由调用方设置）。返回写入的文件数。 */
export async function pipeZip(res: Response, entries: ZipEntry[]): Promise<number> {
  const central: Buffer[] = []
  let offset = 0
  let count = 0
  const MAX = 0xffffffff

  for (const e of entries) {
    let st: fs.Stats
    try {
      st = fs.statSync(e.abs)
    } catch {
      continue // 读不到的直接跳过，不让整包失败
    }
    if (!st.isFile()) continue
    if (st.size >= MAX) throw new Error(`文件超过 4GB，暂不支持打包：${e.name}`)

    const nameBuf = Buffer.from(e.name.replace(/\\/g, '/'), 'utf8')
    const { time, date } = dosDateTime(st.mtime)

    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(0x0808, 6)
    header.writeUInt16LE(0, 8)
    header.writeUInt16LE(time, 10)
    header.writeUInt16LE(date, 12)
    header.writeUInt32LE(0, 14)
    header.writeUInt32LE(0, 18)
    header.writeUInt32LE(0, 22)
    header.writeUInt16LE(nameBuf.length, 26)
    header.writeUInt16LE(0, 28)

    const localOffset = offset
    await write(res, header)
    await write(res, nameBuf)
    offset += 30 + nameBuf.length

    let crc = 0xffffffff
    let size = 0
    const stream = fs.createReadStream(e.abs, { highWaterMark: 1 << 20 })
    for await (const chunk of stream) {
      const buf = chunk as Buffer
      crc = crc32Update(crc, buf)
      size += buf.length
      if (size >= MAX) {
        stream.destroy()
        throw new Error(`文件超过 4GB，暂不支持打包：${e.name}`)
      }
      await write(res, buf)
      offset += buf.length
    }
    crc = (crc ^ 0xffffffff) >>> 0

    const desc = Buffer.alloc(16)
    desc.writeUInt32LE(0x08074b50, 0)
    desc.writeUInt32LE(crc, 4)
    desc.writeUInt32LE(size, 8)
    desc.writeUInt32LE(size, 12)
    await write(res, desc)
    offset += 16

    central.push(centralHeader(nameBuf, crc, size, localOffset, time, date))
    count += 1
  }

  const cdStart = offset
  for (const c of central) {
    await write(res, c)
    offset += c.length
  }
  const cdSize = offset - cdStart

  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(count, 8)
  eocd.writeUInt16LE(count, 10)
  eocd.writeUInt32LE(cdSize, 12)
  eocd.writeUInt32LE(cdStart, 16)
  eocd.writeUInt16LE(0, 20)
  await write(res, eocd)
  res.end()
  return count
}

/**
 * 把若干相对路径（文件或文件夹）展开成 ZIP 条目。
 * 文件夹会被递归展开，包内路径以它的名字为前缀。
 */
export function collectZipEntries(rootAbs: string, rels: string[]): ZipEntry[] {
  const out: ZipEntry[] = []
  const walk = (abs: string, name: string) => {
    let st: fs.Stats
    try {
      st = fs.statSync(abs)
    } catch {
      return
    }
    if (st.isFile()) {
      out.push({ abs, name })
      return
    }
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(abs, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true }))
    for (const e of entries) walk(path.join(abs, e.name), `${name}/${e.name}`)
  }
  for (const rel of rels) {
    const abs = path.join(rootAbs, ...rel.split('/').filter(Boolean))
    let st: fs.Stats
    try {
      st = fs.statSync(abs)
    } catch {
      continue
    }
    // 单个文件：用相对作品根的路径做包内名，避免不同子目录下同名文件互相覆盖
    if (st.isFile()) {
      out.push({ abs, name: rel })
      continue
    }
    walk(abs, path.basename(abs))
  }
  return out
}
