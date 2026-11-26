import type { ReactNode } from 'react'
import { BulkEdit } from '../pages/BulkEdit'
import { Collections } from '../pages/collections/Collections'
import { StartFlow } from '../pages/start/StartFlow'
import { Import } from '../pages/Import'
import { MaterialDetail } from '../pages/MaterialDetail'
import { Materials } from '../pages/Materials'
import { MaterialTypes } from '../pages/MaterialTypes'
import { MultiMode } from '../pages/multi/MultiMode'
import { Overview } from '../pages/org/Overview'
import { Settings } from '../pages/org/Settings'
import { Reports } from '../pages/Reports'
import { Team } from '../pages/Team'
import { link, match } from '../route'
import { useSession } from '../session'
import type { Role } from '../types'
import { NotAllowed, NotFound } from './StatusPages'

interface OrgRoute {
  pattern: string
  minimum: Role
  render: (params: Record<string, string>) => ReactNode
}

// Order matters: "/material/aendern" must come before "/material/:id".
const ROUTES: OrgRoute[] = [
  { pattern: '/uebersicht', minimum: 'viewer', render: () => <Overview /> },
  { pattern: '/material', minimum: 'viewer', render: () => <Materials /> },
  { pattern: '/material/aendern', minimum: 'inspector', render: () => <BulkEdit /> },
  {
    pattern: '/material/:id',
    minimum: 'viewer',
    render: ({ id }) => {
      const materialId = Number(id)
      return Number.isInteger(materialId) && materialId > 0 ? (
        <MaterialDetail key={materialId} id={materialId} />
      ) : null
    },
  },
  { pattern: '/multi', minimum: 'inspector', render: () => <MultiMode /> },
  { pattern: '/typen', minimum: 'viewer', render: () => <MaterialTypes /> },
  { pattern: '/sammlungen', minimum: 'viewer', render: () => <Collections /> },
  { pattern: '/start', minimum: 'viewer', render: () => <StartFlow /> },
  { pattern: '/import', minimum: 'inspector', render: () => <Import /> },
  { pattern: '/auswertung', minimum: 'viewer', render: () => <Reports /> },
  { pattern: '/team', minimum: 'viewer', render: () => <Team /> },
  { pattern: '/einstellungen', minimum: 'admin', render: () => <Settings /> },
]

/** The page for a path inside the organization, e.g. "/material/12". */
export function OrgPage({ sub }: { sub: string }) {
  const { can, path } = useSession()
  const overview = link(path('/uebersicht'))

  for (const route of ROUTES) {
    const params = match(route.pattern, sub)
    if (!params) continue
    if (!can(route.minimum)) return <NotAllowed back={overview} />
    return route.render(params) ?? <NotFound home={overview} />
  }
  return <NotFound home={overview} />
}
