import express from 'express'
import cors from 'cors'
import { getConfig } from './config.js'
import { getDb, closeDb } from './db/connection.js'
import { seedAdmin, authMiddleware } from './auth.js'
import { authRouter } from './routes/auth.js'
import { worksRouter } from './routes/works.js'
import { circlesRouter } from './routes/circles.js'
import { seriesRouter } from './routes/series.js'
import { scanRouter } from './routes/scan.js'
import { mediaRouter } from './routes/media.js'
import { coverRouter } from './routes/cover.js'
import { tagsRouter } from './routes/tags.js'
import { actorsRouter } from './routes/actors.js'
import { settingsRouter } from './routes/settings.js'
import { playsRouter } from './routes/plays.js'
import { prefsRouter } from './routes/prefs.js'
import { favoritesRouter } from './routes/favorites.js'
import { recommendationsRouter } from './routes/recommendations.js'
import { adminRouter } from './routes/admin.js'
import { getSettings } from './settings.js'
import { startRecommendationCalc } from './scanner/jobManager.js'

const config = getConfig()
getDb() // 初始化数据库
seedAdmin() // 首次启动创建默认 admin / 123456

// 启动自检：库文件损坏（多见于容器被强杀 / 掉电）时立刻打日志，
// 而不是等某个接口返回 500 才发现。quick_check 比 integrity_check 快，够用。
try {
  const row = getDb().prepare('PRAGMA quick_check').get() as Record<string, unknown> | undefined
  const result = row ? String(Object.values(row)[0] ?? '') : ''
  if (result && result !== 'ok') {
    console.error('[yuzuki] 数据库自检未通过，库文件可能已损坏：')
    console.error(result)
    console.error('[yuzuki] 处理方式见 README「数据库损坏的恢复」一节')
  }
} catch (e) {
  console.error('[yuzuki] 数据库自检失败（可能已损坏）：', (e as Error).message)
}

// 首次启动 / 首次启用推荐：若已存在作品但还没有任何推荐结果，后台自动计算一次
{
  const settings = getSettings()
  if (settings.recommendation_enabled) {
    const db = getDb()
    const works = (db.prepare('SELECT COUNT(*) AS c FROM works').get() as { c: number }).c
    const recs = (db.prepare('SELECT COUNT(*) AS c FROM work_recommendations').get() as { c: number }).c
    if (works > 1 && recs === 0) void startRecommendationCalc(true)
  }
}

const app = express()
app.use(cors())
// 75MB 上限：默认封面 / 壁纸以 base64 JSON 上传，图片上限 50MB，
// base64 后约膨胀到 66.7MB，所以请求体上限要留出余量（与前端 nginx 的 client_max_body_size 对齐）
app.use(express.json({ limit: '75mb' }))

// 公开接口：健康检查 + 登录
app.get('/api/health', (_req, res) => res.json({ ok: true, ts: new Date().toISOString() }))
app.use('/api/auth', authRouter)

// 其余所有 /api 接口都需要登录
app.use('/api', authMiddleware)
app.use('/api/works', worksRouter)
app.use('/api/circles', circlesRouter)
app.use('/api/series', seriesRouter)
app.use('/api/scan', scanRouter)
app.use('/api/media', mediaRouter)
app.use('/api/cover', coverRouter)
app.use('/api/tags', tagsRouter)
app.use('/api/actors', actorsRouter)
app.use('/api/settings', settingsRouter)
app.use('/api/plays', playsRouter)
app.use('/api/prefs', prefsRouter)
app.use('/api/favorites', favoritesRouter)
app.use('/api/recommendations', recommendationsRouter)
app.use('/api/admin', adminRouter)

app.use('/api', (_req, res) => res.status(404).json({ error: 'not found' }))

// 优雅退出：docker stop / Ctrl+C 会先收到 SIGTERM/SIGINT，
// 这里主动关库（WAL checkpoint），比被 SIGKILL 强杀安全得多。
let closing = false
const shutdown = (signal: string) => {
  if (closing) return
  closing = true
  console.log(`[yuzuki] 收到 ${signal}，正在关闭数据库…`)
  closeDb()
  process.exit(0)
}
process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))

app.listen(config.port, () => {
  console.log(`[yuzuki] backend listening on http://0.0.0.0:${config.port}`)
  console.log(`[yuzuki] data dir: ${config.dataDir}`)
})
