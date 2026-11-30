// 设备台账/测点/读数/指令/告警七张表都没有 tenant_id，后端整组挂了
// core.RequirePlatformFeature()（plugins/devicehub/handler.go）：非平台调用方进页面就看不到
// 别人的设备，也下不了别人的指令。platform: true 让前端在发请求之前先给解释页。
import { lazy } from 'react'
import type { ModuleRoute } from '@/framework/router/types'

// 总览与监控合成一个菜单，页内 Tab 切换。旧路由保留为深链入口（通知、历史链接），
// 不再进菜单；两条 API 都要求 devicehub:list，所以路由守卫也统一按 list 放行。
const DeviceCenterPage = lazy(() => import('./DeviceCenterPage'))

export const routes: ModuleRoute[] = [
  {
    path: 'devicehub',
    component: DeviceCenterPage,
    perm: 'devicehub:list',
    platform: true,
    menu: { title: 'plugin_devicehub.center.menu', icon: 'Gauge', order: 63, group: 'system' },
  },
  {
    path: 'devicehub/overview',
    component: DeviceCenterPage,
    perm: 'devicehub:list',
    platform: true,
    hidden: true,
  },
  {
    path: 'devicehub/monitor',
    component: DeviceCenterPage,
    perm: 'devicehub:list',
    platform: true,
    hidden: true,
  },
]
