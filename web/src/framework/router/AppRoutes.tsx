import { Suspense, lazy, useMemo } from 'react'
import { Navigate, Route, Routes, matchPath, useLocation } from 'react-router-dom'
import { RequireAuth } from '@/framework/auth/RequireAuth'
import { checkPerm } from '@/framework/auth/usePermission'
import { useAuth } from '@/framework/auth/useAuth'
import ForbiddenPage from '@/framework/pages/ForbiddenPage'
import NotFoundPage from '@/framework/pages/NotFoundPage'
import PlatformOnlyPage from '@/framework/pages/PlatformOnlyPage'
import PluginInactivePage from '@/framework/pages/PluginInactivePage'
import { PageLoading } from '@/framework/components/PageLoading'
import { useActivePlugins } from '@/framework/modules/plugin/active'
import { allRoutes, buildMenuTree, discoverRoutes } from './discover'
import type { ModuleRoute } from './types'

// 第三方登录 / 绑定的授权回调落地页：不要求已登录（登录场景尚无令牌）
const OAuthCallbackPage = lazy(() => import('@/framework/pages/OAuthCallbackPage'))
const McpConfirmationPage = lazy(() => import('@/framework/pages/McpConfirmationPage'))
// 登录页与后台布局壳按需加载：避免登录页把 zod/react-hook-form 等表单栈打进首屏主包。
const LoginPage = lazy(() => import('@/framework/pages/LoginPage'))
const AppLayout = lazy(() => import('@/framework/layout/AppLayout').then((m) => ({ default: m.AppLayout })))

function Guarded({ route }: { route: ModuleRoute }) {
  const perms = useAuth((s) => s.perms)
  const platform = useAuth((s) => s.user?.platform)
  const active = useActivePlugins()
  const plugin = route.requiresPlugin ?? route.plugin
  if (!checkPerm(perms, route.perm)) return <ForbiddenPage />
  // 平台级插件（表里没有 tenant_id，读也会把别的租户的记录带走）：后端整组挂了
  // RequirePlatformFeature，这里只负责不让人撞一串 403。判据只认服务端明确说了 false——
  // 旧后端没这个字段时照常渲染，由后端自己挡（UI 判据缺件不该把平台管理员也关在门外）。
  if (route.platform && platform === false) return <PlatformOnlyPage />
  // 插件页：先确认插件已启用，再渲染页面本身（否则未启用插件的页面会发出一串必然 404 的请求）。
  // active.data 为 null 表示问不到（mock / 旧后端 / 网络错误），按未知处理，不拦。
  if (plugin) {
    if (active.isPending) return <PageLoading />
    if (active.data && !active.data.includes(plugin)) return <PluginInactivePage />
  }
  const Component = route.component
  return (
    <Suspense fallback={<PageLoading />}>
      <Component />
    </Suspense>
  )
}

/** 未启用插件的路由已在注册阶段被过滤：命中这类地址时给出明确的「插件未启用」页，而不是普通 404。 */
function NotFoundOrInactive() {
  const location = useLocation()
  const active = useActivePlugins()
  if (!active.isPending && active.data) {
    const hit = allRoutes.some((r) => {
      const plugin = r.requiresPlugin ?? r.plugin
      return (
        plugin &&
        !active.data!.includes(plugin) &&
        matchPath({ path: `/${r.path}`, end: true }, location.pathname) != null
      )
    })
    if (hit) return <PluginInactivePage />
  }
  return <NotFoundPage />
}

function HomeRedirect() {
  const perms = useAuth((s) => s.perms)
  const active = useActivePlugins()
  const activeIds = active.isPending ? undefined : (active.data ?? null)
  const first = useMemo(() => buildMenuTree(perms, undefined, activeIds)[0]?.children?.[0]?.path, [perms, activeIds])
  return first ? <Navigate to={first} replace /> : <ForbiddenPage />
}

export function AppRoutes() {
  const active = useActivePlugins()
  const activeIds = active.isPending ? undefined : (active.data ?? null)
  const routes = useMemo(() => discoverRoutes(activeIds), [activeIds])
  return (
    <Routes>
      <Route
        path="/login"
        element={
          <Suspense fallback={<PageLoading />}>
            <LoginPage />
          </Suspense>
        }
      />
      <Route
        path="/login/oauth/:provider"
        element={
          <Suspense fallback={<PageLoading />}>
            <OAuthCallbackPage />
          </Suspense>
        }
      />
      {/* 已初始化的进程里向导不存在，直接去登录页 */}
      <Route path="/setup" element={<Navigate to="/login" replace />} />
      <Route
        path="/mcp/confirmations/:id"
        element={
          <RequireAuth>
            <Suspense fallback={<PageLoading />}>
              <McpConfirmationPage />
            </Suspense>
          </RequireAuth>
        }
      />
      {/* fullscreen 路由：有鉴权但无布局壳（数据大屏 / 三维场景等沉浸页面），先于布局分支注册 */}
      {routes
        .filter((r) => r.fullscreen)
        .map((r) => (
          <Route
            key={r.path}
            path={r.path}
            element={
              <RequireAuth>
                <Guarded route={r} />
              </RequireAuth>
            }
          />
        ))}
      <Route
        element={
          <RequireAuth>
            <Suspense fallback={<PageLoading />}>
              <AppLayout />
            </Suspense>
          </RequireAuth>
        }
      >
        <Route index element={<HomeRedirect />} />
        {routes
          .filter((r) => !r.fullscreen)
          .map((r) => (
            <Route key={r.path} path={r.path} element={<Guarded route={r} />} />
          ))}
        <Route path="403" element={<ForbiddenPage />} />
        <Route path="*" element={<NotFoundOrInactive />} />
      </Route>
    </Routes>
  )
}

export default AppRoutes
