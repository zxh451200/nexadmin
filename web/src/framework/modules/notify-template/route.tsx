import { lazy } from 'react'
import type { ModuleRoute } from '@/framework/router/types'

export const routes: ModuleRoute[] = [
  {
    path: 'system/notify-template',
    component: lazy(() => import('./NotifyTemplatePage')),
    perm: 'notifytemplate:list',
    menu: { title: 'notifyTemplate.menu', icon: 'Mail', order: 65, group: 'system' },
  },
]
