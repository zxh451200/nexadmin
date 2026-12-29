import { Fragment, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useOutlet } from 'react-router-dom'
import { ChevronsUpDown, Download, FoldHorizontal, LogOut, Maximize, Menu, Minimize, PanelLeftClose, PanelLeftOpen, RotateCw, Search, UnfoldHorizontal, UserRound } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { useAuth } from '@/framework/auth/useAuth'
import { LanguageSwitch } from '@/framework/i18n/LanguageSwitch'
import '@/framework/i18n/zod'
import { api } from '@/framework/request/http'
import { useActivePlugins } from '@/framework/modules/plugin/active'
import { buildMenuFromServer, buildMenuTree, findMenuTrail, firstLeafPath, homePathOf, type ServerMenu } from '@/framework/router/discover'
import { ThemeToggle } from '@/framework/theme/ThemeToggle'
import { Avatar, AvatarFallback, AvatarImage } from '@/framework/ui/avatar'
import { Badge } from '@/framework/ui/badge'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/framework/ui/breadcrumb'
import { Button } from '@/framework/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/framework/ui/dropdown-menu'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/framework/ui/sheet'
import { PageLoading } from '@/framework/components/PageLoading'
import { AnnouncementPopup } from './AnnouncementPopup'
import { CommandMenu } from './CommandMenu'
import { JobIndicator } from './JobIndicator'
import { NotificationBell } from './NotificationBell'
import { Sidebar } from './Sidebar'
import { TabsBar } from './TabsBar'
import { TenantExpireBanner } from './TenantExpireBanner'
import { HOME_PATH, MAX_CACHED_PAGES, resolveTab, useTabs } from './tabs-store'
import { Watermark } from './Watermark'
import { useIsMobile } from '@/framework/hooks/use-mobile'
import { PageActiveContext } from '@/framework/hooks/use-page-active'
import { useDemoMode } from '@/framework/hooks/use-demo-mode'
import { useIosInstallHint, usePwaInstall } from '@/framework/pwa/install'

const COLLAPSE_KEY = 'nex-sidebar-collapsed'
const CONTENT_WIDE_KEY = 'nex-content-wide'

function UserMenu() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { user, logout } = useAuth()
  const { canInstall, install } = usePwaInstall()
  const name = user?.nickname || user?.username || ''

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="h-9 gap-2 px-2" aria-label={t('layout.userMenu')}>
          {/* 手机端昵称隐藏，没有头像时用首字占位，避免触发器只剩空白胶囊。 */}
          {user?.avatar ? (
            <Avatar className="size-7">
              <AvatarImage src={user.avatar} alt="" />
            </Avatar>
          ) : (
            <Avatar className="size-7 md:hidden">
              <AvatarFallback className="text-sm font-medium">{name.slice(0, 1).toUpperCase()}</AvatarFallback>
            </Avatar>
          )}
          <span className="hidden max-w-28 truncate text-sm md:inline">{name}</span>
          <ChevronsUpDown className="hidden size-3.5 text-muted-foreground md:inline" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {/* 头部：头像 + 账号单行。昵称已在顶栏展示，这里不重复；底色块把头部与菜单项区隔开 */}
        <DropdownMenuLabel className="flex items-center gap-3 rounded-sm bg-muted/60 px-2 py-2.5 font-normal">
          <Avatar className="size-9 border border-border shadow-xs">
            {user?.avatar && <AvatarImage src={user.avatar} alt="" />}
            <AvatarFallback className="text-sm font-medium">{name.slice(0, 1).toUpperCase()}</AvatarFallback>
          </Avatar>
          <p className="min-w-0 flex-1 truncate text-sm font-medium leading-5">{user?.username}</p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="min-h-9 md:min-h-8" onSelect={() => navigate('/profile')}>
          <UserRound className="size-4" aria-hidden="true" />
          {t('layout.profile')}
        </DropdownMenuItem>
        {canInstall && (
          <DropdownMenuItem className="min-h-9 md:min-h-8" onSelect={() => void install()}>
            <Download className="size-4" aria-hidden="true" />
            {t('pwa.install')}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          className="min-h-9 md:min-h-8"
          onSelect={async () => {
            await logout()
            navigate('/login', { replace: true })
          }}
        >
          <LogOut className="size-4" aria-hidden="true" />
          {t('layout.logout')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function AppLayout() {
  const { t } = useTranslation()
  const location = useLocation()
  const perms = useAuth((s) => s.perms)
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSE_KEY) === '1')
  const [mobileOpen, setMobileOpen] = useState(false)
  const [cmdOpen, setCmdOpen] = useState(false)
  const [refreshes, setRefreshes] = useState<Record<string, number>>({})
  const [cache, setCache] = useState<Map<string, ReactNode>>(() => new Map())
  const scrollTops = useRef(new Map<string, number>())
  const mainRef = useRef<HTMLElement>(null)
  const outlet = useOutlet()
  const tabs = useTabs((s) => s.tabs)
  const [isFullscreen, setIsFullscreen] = useState(() => !!document.fullscreenElement)
  // 内容宽度（模板 layout-controls）：comfortable = 默认 max-w-7xl；wide = 去掉限宽，宽表铺满
  const [contentWide, setContentWide] = useState(() => localStorage.getItem(CONTENT_WIDE_KEY) === '1')
  const isMobile = useIsMobile()
  const isMac = /mac|iphone|ipad/i.test(navigator.platform)
  const demo = useDemoMode()
  useIosInstallHint()

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void document.documentElement.requestFullscreen?.()
  }

  const toggleContentWide = () => {
    const next = !contentWide
    setContentWide(next)
    try {
      localStorage.setItem(CONTENT_WIDE_KEY, next ? '1' : '0')
    } catch {
      // 存储不可用时仅本次生效
    }
    // 当前内容区本来就没到 max-w-7xl 时，切换不会改变布局，给一句明确反馈避免以为按钮坏了
    toast.info(t(next ? 'layout.contentWide' : 'layout.contentComfort'))
  }
  useEffect(() => {
    const onChange = () => setIsFullscreen(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  // 侧边栏来自后端菜单（菜单管理里改了会立即生效，键以 sysMenu 开头以便一起刷新）；后端取不到时退回到按路由生成
  const { data: serverMenu, isError } = useQuery({
    queryKey: ['sysMenu', 'mine'],
    queryFn: () => api.get<ServerMenu[]>('/menus/mine', undefined, { silent: true }),
    staleTime: 60_000,
    retry: false,
  })
  // 插件失效（过期 / 吊销 / 未授权）时，它的菜单项也一并隐藏，不留点了就报错的入口
  const { data: activePlugins } = useActivePlugins()
  const menu = useMemo(
    () => (serverMenu ? buildMenuFromServer(serverMenu, perms, undefined, activePlugins) : isError ? buildMenuTree(perms, undefined, activePlugins) : []),
    [serverMenu, isError, perms, activePlugins],
  )
  const activeKey = resolveTab(menu, location.pathname).path
  // Logo 与面包屑「首页」的落点：菜单里第一个能进的页面（无权限进工作台时也能落到自己的首页）
  const homePath = useMemo(() => homePathOf(menu, HOME_PATH), [menu])
  const refresh = useCallback(() => setRefreshes((r) => ({ ...r, [activeKey]: (r[activeKey] ?? 0) + 1 })), [activeKey])

  // keep-alive：记录每个标签最近一次渲染的 outlet 元素；LRU 上限 MAX_CACHED_PAGES，已关闭的标签随即卸载
  useEffect(() => {
    if (isMobile) return
    const open = new Set(tabs.map((x) => x.path))
    setCache((prev) => {
      const next = new Map(prev)
      next.delete(activeKey)
      next.set(activeKey, outlet)
      for (const k of [...next.keys()]) if (k !== activeKey && !open.has(k)) next.delete(k)
      while (next.size > MAX_CACHED_PAGES) next.delete(next.keys().next().value as string)
      return next
    })
  }, [activeKey, location.pathname, location.search, location.hash, tabs, isMobile]) // eslint-disable-line react-hooks/exhaustive-deps

  // 切换标签后恢复该页的滚动位置
  useLayoutEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = scrollTops.current.get(activeKey) ?? 0
  }, [activeKey])

  // 按标签顺序排列，切换时 DOM 不会被重排；当前页若还没进 tabs 则排在最后
  const tabOrder = tabs.map((x) => x.path)
  const pageKeys = tabOrder.filter((k) => k === activeKey || cache.has(k))
  if (!pageKeys.includes(activeKey)) pageKeys.push(activeKey)
  const trail = findMenuTrail(menu, location.pathname).filter((n) => n.title) // 顶级单项的分组没有标题，不进面包屑

  const toggleCollapsed = () => {
    setCollapsed((c) => {
      localStorage.setItem(COLLAPSE_KEY, c ? '0' : '1')
      return !c
    })
  }

  return (
    <div className="flex h-dvh bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only z-50 rounded-md bg-primary px-3 py-2 text-primary-foreground focus:not-sr-only focus:absolute focus:inset-s-2 focus:top-2"
      >
        {t('layout.skipToContent')}
      </a>

      <aside className={cn('hidden shrink-0 border-e border-border transition-[width] duration-(--motion-base) ease-(--ease-standard) motion-reduce:transition-none md:block', collapsed ? 'w-16' : 'w-64')}>
        <Sidebar menu={menu} homePath={homePath} collapsed={collapsed} onToggleCollapse={toggleCollapsed} />
      </aside>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="start" className="w-72 p-0" closeLabel={t('common.close')} closeClassName="top-1.5 inset-e-4 md:top-3">
          <SheetTitle className="sr-only">{t('layout.navigation')}</SheetTitle>
          <SheetDescription className="sr-only">{t('layout.navigation')}</SheetDescription>
          <Sidebar menu={menu} homePath={homePath} onNavigate={() => setMobileOpen(false)} />
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-1 border-b border-border bg-background/80 px-2 backdrop-blur-sm md:gap-2 md:px-4">
          <Button variant="ghost" size="icon" className="size-11 md:hidden" aria-label={t('layout.openMenu')} onClick={() => setMobileOpen(true)}>
            <Menu className="size-5" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="hidden size-9 md:inline-flex"
            aria-label={collapsed ? t('layout.expandSidebar') : t('layout.collapseSidebar')}
            onClick={toggleCollapsed}
          >
            {collapsed ? <PanelLeftOpen className="size-4" aria-hidden="true" /> : <PanelLeftClose className="size-4" aria-hidden="true" />}
          </Button>

          <Breadcrumb className="min-w-0 flex-1">
            <BreadcrumbList className="flex-nowrap">
              <BreadcrumbItem className="hidden md:inline-flex">
                <BreadcrumbLink asChild>
                  <Link to={homePath}>{t('layout.home')}</Link>
                </BreadcrumbLink>
              </BreadcrumbItem>
              {trail.map((node, i) => (
                <Fragment key={node.key}>
                  <BreadcrumbSeparator className="hidden md:list-item" />
                  <BreadcrumbItem className={cn('min-w-0', i === 0 && 'hidden md:inline-flex')}>
                    {i === trail.length - 1 ? (
                      <BreadcrumbPage className="truncate">{t(node.title)}</BreadcrumbPage>
                    ) : firstLeafPath(node) ? (
                      // 目录本身没有页面，点击跳到它下面第一个页面
                      <BreadcrumbLink asChild>
                        <Link to={firstLeafPath(node)!} className="truncate">
                          {t(node.title)}
                        </Link>
                      </BreadcrumbLink>
                    ) : (
                      <span className="truncate text-muted-foreground">{t(node.title)}</span>
                    )}
                  </BreadcrumbItem>
                </Fragment>
              ))}
            </BreadcrumbList>
          </Breadcrumb>

          {/* 演示站标记（config demo.enabled）：顶栏常驻提醒，手机端靠登录页徽标 */}
          {demo && (
            <Badge variant="warning" className="hidden shrink-0 md:inline-flex">
              {t('layout.demoBadge')}
            </Badge>
          )}

          <Button
            variant="outline"
            className="hidden h-9 w-56 justify-start gap-2 px-3 text-sm font-normal text-muted-foreground md:inline-flex"
            aria-label={t('cmdk.open')}
            onClick={() => setCmdOpen(true)}
          >
            <Search className="size-4" aria-hidden="true" />
            <span className="flex-1 truncate text-start">{t('cmdk.placeholder')}</span>
            <kbd className="rounded border border-border bg-muted px-1.5 text-xs">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
          </Button>
          <Button variant="ghost" size="icon" className="size-11 md:hidden" aria-label={t('cmdk.open')} onClick={() => setCmdOpen(true)}>
            <Search className="size-5" aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="icon" className="hidden size-9 md:inline-flex" aria-label={t('tabs.refreshPage')} onClick={refresh}>
            <RotateCw className="size-4" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="hidden size-9 md:inline-flex"
            aria-label={isFullscreen ? t('tabs.exitFullscreen') : t('tabs.fullscreen')}
            onClick={toggleFullscreen}
          >
            {isFullscreen ? <Minimize className="size-4" aria-hidden="true" /> : <Maximize className="size-4" aria-hidden="true" />}
          </Button>
          {/* 内容宽度切换：默认舒适（max-w-7xl），宽表页可切全宽铺满 */}
          <Button
            variant="ghost"
            size="icon"
            className={cn('hidden size-9 md:inline-flex', contentWide && 'bg-primary/10 text-primary')}
            aria-label={contentWide ? t('layout.contentComfort') : t('layout.contentWide')}
            title={contentWide ? t('layout.contentComfort') : t('layout.contentWide')}
            onClick={toggleContentWide}
          >
            {contentWide ? <FoldHorizontal className="size-4" aria-hidden="true" /> : <UnfoldHorizontal className="size-4" aria-hidden="true" />}
          </Button>
          <LanguageSwitch />
          <ThemeToggle />
          <JobIndicator />
          <NotificationBell />
          <UserMenu />
        </header>

        <TenantExpireBanner />

        {!isMobile && <TabsBar menu={menu} onRefresh={refresh} />}

        <main
          id="main-content"
          ref={mainRef}
          data-content-wide={contentWide || undefined}
          className="min-h-0 flex-1 overflow-y-auto pb-safe"
          tabIndex={-1}
          onScroll={(e) => scrollTops.current.set(activeKey, e.currentTarget.scrollTop)}
        >
          {isMobile ? (
            <Suspense fallback={<PageLoading />}>{outlet}</Suspense>
          ) : (
            // 每个标签一个容器，非当前的用 hidden 隐藏而不卸载，状态（筛选、分页等）得以保留；
            // 活动页签给 h-full：满高页（DataTable fill）的 h-full 链条从这里接上主区高度，
            // 普通页面根元素没有 h-full，高度仍是内容自适应，不受影响
            pageKeys.map((k) => (
              <div key={`${k}#${refreshes[k] ?? 0}`} className={k === activeKey ? 'h-full' : 'hidden'}>
                <PageActiveContext.Provider value={k === activeKey}>
                  <Suspense fallback={<PageLoading />}>{k === activeKey ? outlet : cache.get(k)}</Suspense>
                </PageActiveContext.Provider>
              </div>
            ))
          )}
        </main>
      </div>

      <AnnouncementPopup />
      <CommandMenu menu={menu} open={cmdOpen} onOpenChange={setCmdOpen} />
      <Watermark />
    </div>

  )
}

export default AppLayout
