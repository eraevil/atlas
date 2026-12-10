import express from 'express'
import fs from 'node:fs'
import path from 'node:path'
import { env, webDistCandidates } from './env.js'
import { createRouter } from './routes.js'
import { createV1Router } from './v1.js'
import { ApiError } from './util/http.js'
import { ensureDataDirs } from './wiki/store.js'

const app = express()
app.disable('x-powered-by')
app.set('trust proxy', 1)
app.use(express.json({ limit: '24mb' }))

// Compact request log for /api (skip SSE streams which stay open).
app.use((req, res, next) => {
  if (!req.path.startsWith('/api')) return next()
  const started = Date.now()
  res.on('finish', () => {
    if (res.getHeader('content-type')?.toString().includes('text/event-stream')) return
    const ms = Date.now() - started
    console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${ms}ms`)
  })
  next()
})

app.use('/v1', createV1Router())
app.use('/api', createRouter())
app.use('/api', (_req, res) => {
  res.status(404).json({ error: { message: '接口不存在', code: 'not_found' } })
})

const dist = webDistCandidates().find((dir) => fs.existsSync(path.join(dir, 'index.html')))
if (dist) {
  app.use(express.static(dist, { index: false, maxAge: '1h', setHeaders: (res, file) => {
    if (file.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache')
  } }))
  app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')))
} else {
  app.get('/', (_req, res) => {
    res.type('text/plain').send(
      [
        'Atlas API 正在运行，但没有找到前端构建产物。',
        '',
        '开发模式：  npm run dev   （然后访问 http://127.0.0.1:5173）',
        '生产模式：  npm run build && npm start',
        '',
      ].join('\n'),
    )
  })
}

// Express error handler: always answer JSON for /api, never leak stack traces in prod.
app.use((err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const apiError = err instanceof ApiError ? err : null
  const status = apiError?.status ?? (err as { status?: number })?.status ?? 500
  const tooLarge = (err as { type?: string } | null)?.type === 'entity.too.large'
  const message =
    apiError?.message ??
    (tooLarge
      ? '请求内容过大：文件上限 32MB'
      : err instanceof SyntaxError
        ? '请求体不是合法 JSON'
        : err instanceof Error
          ? err.message
          : '服务器内部错误')
  if (status >= 500) console.error('[atlas] error:', err)
  if (res.headersSent) {
    res.end()
    return
  }
  if (req.path.startsWith('/api')) {
    res.status(status).json({ error: { message, code: apiError?.code ?? 'internal' } })
  } else {
    res.status(status).type('text/plain').send(message)
  }
})

async function main(): Promise<void> {
  await ensureDataDirs()
  const server = app.listen(env.port, env.host, () => {
    const where = env.host === '0.0.0.0' ? 'localhost' : env.host
    console.log('')
    console.log(`  Atlas  ·  ${env.appName} ${env.version}`)
    console.log(`  ➜  http://${where}:${env.port}`)
    console.log(`  ➜  data: ${env.dataDir}`)
    console.log(`  ➜  auth: ${env.password ? 'password enabled' : 'disabled (local only)'}`)
    if (!dist) console.log('  !  前端未构建：npm run build（或用 npm run dev 开发）')
    console.log('')
  })

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`端口 ${env.port} 已被占用。换一个端口：PORT=8788 npm start`)
      process.exit(1)
    }
    throw err
  })

  const shutdown = (signal: string) => {
    console.log(`\n[atlas] ${signal} received, shutting down…`)
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 5000).unref()
  }
  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
}

main().catch((err) => {
  console.error('[atlas] failed to start:', err)
  process.exit(1)
})

