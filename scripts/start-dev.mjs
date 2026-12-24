// NexAdmin 本地一键启动（三平台共用）：构建后端 → 起 8080 + 5173 → Ctrl-C 一起停。
// 入口：scripts/start-dev.sh / start-dev.command / start-dev.bat。
import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import net from 'node:net'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
process.chdir(root)
mkdirSync(join(root, 'logs'), { recursive: true })
mkdirSync(join(root, 'bin'), { recursive: true })

const viteBin = join(root, 'web/node_modules/vite/bin/vite.js')
// 新 clone 没有 web/node_modules：先说清楚再走，别等后端编译完才看到 Vite 报 MODULE_NOT_FOUND。
if (!existsSync(viteBin)) {
  console.error('前端依赖未安装（缺 web/node_modules），先执行: cd web && npm ci')
  process.exit(1)
}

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

// start / reinit 托管的后台服务会留下 data/run/nexadmin.pid；占着端口的是它，就直接给出停止命令。
function backgroundService(port) {
  try {
    const p = JSON.parse(readFileSync(join(root, 'data/run/nexadmin.pid'), 'utf8'))
    if (p.port !== port || !Number.isInteger(p.pid)) return null
    process.kill(p.pid, 0) // 抛错说明进程已不在，只是过期文件
    return p.pid
  } catch {
    return null
  }
}

for (const p of [8080, 5173]) {
  if (!(await portBusy(p))) continue
  const pid = backgroundService(p)
  console.error(pid
    ? `端口 ${p} 被后台服务占用（pid ${pid}，由 start / reinit 拉起）。先停掉它：go run ./cmd/server stop`
    : `端口 ${p} 已被占用，先停掉现有服务再运行本脚本。`)
  process.exit(1)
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
const web = spawn(process.execPath, [viteBin], {
  cwd: join(root, 'web'),
  env: { ...process.env, VITE_MOCK: 'false', npm_package_version: pkg.version },
  stdio: ['ignore', webFd, webFd],
})
closeSync(backFd)
closeSync(webFd)

let stopping = false
// 退出码只在这里给：stop() 先登记 exit(0)、fail() 再登记 exit(1) 的话，同延迟先登记的先触发，失败也会以 0 退出。
function stop(code = 0) {
  if (stopping) return
  stopping = true
  for (const c of [back, web]) if (c.exitCode === null) c.kill()
  if (code === 0) console.log('已停止前后端')
  setTimeout(() => process.exit(code), 300)
}
function fail(msg) {
  if (stopping) return
  console.error(`${msg}\n== 后端日志 ==\n${tail(backLog)}\n== 前端日志 ==\n${tail(webLog)}`)
  stop(1)
}
process.on('SIGINT', () => stop())
process.on('SIGTERM', () => stop())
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
