// NexAdmin 本地一键启动（三平台共用）：构建后端 → 起 8080 + 5173 → Ctrl-C 一起停。
import { spawn } from 'node:child_process'
import { closeSync, mkdirSync, openSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import net from 'node:net'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
process.chdir(root)
mkdirSync(join(root, 'logs'), { recursive: true })
mkdirSync(join(root, 'bin'), { recursive: true })

const backLog = join(root, 'logs/dev-backend.log')
const webLog = join(root, 'logs/dev-web.log')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const probe = (host, port) => new Promise((done) => {
  const s = net.connect({ host, port })
  const finish = (v) => { s.destroy(); done(v) }
  s.setTimeout(300, () => finish(false))
  s.once('connect', () => finish(true))
  s.once('error', () => finish(false))
})
// Vite 8 可能只监听 ::1（localhost），后端监听 0.0.0.0，两边都要探。
const portBusy = async (port) => (await probe('127.0.0.1', port)) || (await probe('::1', port))

function tail(file) {
  try { return readFileSync(file, 'utf8').trimEnd().split('\n').slice(-20).join('\n') }
  catch { return '(无日志)' }
}

for (const p of [8080, 5173]) {
  if (await portBusy(p)) {
    console.error(`端口 ${p} 已被占用，先停掉现有服务再运行本脚本。`)
    process.exit(1)
  }
}

console.log('构建后端...')
const bin = join(root, 'bin', process.platform === 'win32' ? 'nexadmin-server-dev.exe' : 'nexadmin-server-dev')
const build = spawn('go', ['build', '-o', bin, './cmd/server'], { cwd: root, stdio: 'inherit' })
const buildCode = await new Promise((r) => {
  build.once('error', (e) => { console.error(e.message); r(1) })
  build.once('exit', (c) => r(c ?? 1))
})
if (buildCode !== 0) process.exit(buildCode)

const backFd = openSync(backLog, 'w')
const webFd = openSync(webLog, 'w')
const back = spawn(bin, [], { cwd: root, stdio: ['ignore', backFd, backFd] })
const pkg = JSON.parse(readFileSync(join(root, 'web/package.json'), 'utf8'))
const web = spawn(process.execPath, [join(root, 'web/node_modules/vite/bin/vite.js')], {
  cwd: join(root, 'web'),
  env: { ...process.env, VITE_MOCK: 'false', npm_package_version: pkg.version },
  stdio: ['ignore', webFd, webFd],
})
closeSync(backFd)
closeSync(webFd)

let stopping = false
function stop() {
  if (stopping) return
  stopping = true
  for (const c of [back, web]) if (c.exitCode === null) c.kill()
  console.log('已停止前后端')
  setTimeout(() => process.exit(0), 300)
}
function fail(msg) {
  if (stopping) return
  console.error(`${msg}\n== 后端日志 ==\n${tail(backLog)}\n== 前端日志 ==\n${tail(webLog)}`)
  stop()
  setTimeout(() => process.exit(1), 300)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
for (const c of [back, web]) c.once('exit', () => { if (!stopping) fail('后端或前端进程已退出：') })

const deadline = Date.now() + 30000
let ready = false
while (Date.now() < deadline && !stopping) {
  const up8080 = await portBusy(8080)
  const up5173 = await portBusy(5173)
  if (process.env.NEXADMIN_DEV_DEBUG) console.log(`[dev] 8080=${up8080} 5173=${up5173}`)
  if (up8080 && up5173) { ready = true; break }
  await sleep(300)
}
if (!stopping && !ready) fail('端口未就绪：')

if (!stopping) {
  console.log('后端 http://localhost:8080  日志 logs/dev-backend.log')
  console.log('前端 http://localhost:5173  日志 logs/dev-web.log（VITE_MOCK=false，连真后端）')
  console.log('Ctrl-C 停止全部')
}
setInterval(() => {}, 1000)
