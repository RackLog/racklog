import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from 'react'
import {
  acceptInvitation,
  ApiError,
  createOrganization,
  getMe,
  lookupInvitation,
  setOrganization,
} from './api'
import { roleLabel } from './format'
import { BulkEdit } from './pages/BulkEdit'
import { Import } from './pages/Import'
import { MaterialDetail } from './pages/MaterialDetail'
import { Materials } from './pages/Materials'
import { MaterialTypes } from './pages/MaterialTypes'
import { Reports } from './pages/Reports'
import { Team } from './pages/Team'
import { link, navigate, useRoute } from './route'
import { roleAtLeast, SessionProvider, type Session } from './session'
import type { InvitationInfo, Me, Role, UserOrganization } from './types'
import { Button, Card, Modal, Notice, SelectField, Tabs, TextField } from './ui'

const ORGANIZATION_KEY = 'racklog.organization'

// Remembers the last organization on this device. Purely a convenience: the
// app works without it, e.g. in a private window.
function rememberedOrganization(): number | null {
  try {
    const value = Number(localStorage.getItem(ORGANIZATION_KEY))
    return Number.isInteger(value) && value > 0 ? value : null
  } catch {
    return null
  }
}

function rememberOrganization(id: number): void {
  try {
    localStorage.setItem(ORGANIZATION_KEY, String(id))
  } catch {
    // Storage is unavailable, nothing to do.
  }
}

function pickOrganization(organizations: UserOrganization[], preferred: number | null): number | null {
  for (const wanted of [preferred, rememberedOrganization()]) {
    if (organizations.some((o) => o.id === wanted)) return wanted
  }
  return organizations[0]?.id ?? null
}

const TABS: { label: string; area: string; minimum: Role }[] = [
  { label: 'Material', area: 'material', minimum: 'viewer' },
  { label: 'Materialtypen', area: 'typen', minimum: 'viewer' },
  { label: 'Import', area: 'import', minimum: 'inspector' },
  { label: 'Auswertung', area: 'auswertung', minimum: 'viewer' },
  { label: 'Team', area: 'team', minimum: 'viewer' },
]

export interface HomeProps {
  /** Token of an invitation link the user arrived with, or null. */
  invitation: string | null
  onLogout: () => void
}

/** Everything behind the login: organization switcher, navigation and pages. */
export function Home({ invitation, onLogout }: HomeProps) {
  const [me, setMe] = useState<Me | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [error, setError] = useState(false)
  const [creating, setCreating] = useState(false)
  const route = useRoute()
  // "/material/12" belongs to the area "material", the default.
  const area = route.split('/')[1] || 'material'

  // The API client must know the organization before any page loads its
  // data, so it is set here and not in an effect.
  function select(id: number | null) {
    setOrganization(id)
    if (id !== null) rememberOrganization(id)
    setSelected(id)
  }

  /**
   * Takes over a freshly loaded user. Switches to `preferred` if given,
   * otherwise stays where the user is as long as they still belong there.
   */
  const apply = useCallback((loaded: Me, preferred: number | null) => {
    setMe(loaded)
    setSelected((current) => {
      const next = pickOrganization(loaded.organizations, preferred ?? current)
      setOrganization(next)
      if (next !== null) rememberOrganization(next)
      return next
    })
  }, [])

  /** Loads the user and their organizations again. */
  const reload = useCallback(
    async (preferred: number | null = null) => apply(await getMe(), preferred),
    [apply],
  )

  useEffect(() => {
    let cancelled = false
    getMe()
      .then((loaded) => !cancelled && apply(loaded, null))
      .catch(() => !cancelled && setError(true))
    return () => {
      cancelled = true
    }
  }, [apply])

  const organization = me?.organizations.find((o) => o.id === selected) ?? null

  const session = useMemo<Session | null>(
    () =>
      me && organization
        ? {
            me,
            organization,
            can: (minimum: Role) => roleAtLeast(organization.role, minimum),
            reload: () => reload(),
          }
        : null,
    [me, organization, reload],
  )

  return (
    <>
      <header className="topbar">
        <strong>RackLog</strong>
        {me && me.organizations.length > 0 && (
          <SelectField<number | 'new'>
            label="Organisation"
            hideLabel
            options={[
              ...me.organizations.map((o) => ({ value: o.id, label: o.name })),
              ...(me.can_create_organization
                ? [{ value: 'new' as const, label: '+ Neue Organisation …' }]
                : []),
            ]}
            value={selected}
            onChange={(id) => {
              if (id === 'new') {
                setCreating(true)
                return
              }
              select(id)
              // A detail page belongs to the old organization, so leave it.
              if (route.startsWith('/material/')) navigate('/material')
            }}
          />
        )}
        <Button variant="ghost" onClick={onLogout}>
          Abmelden
        </Button>
      </header>

      {session && !invitation && (
        <Tabs
          label="Bereiche"
          items={TABS.filter((tab) => session.can(tab.minimum)).map((tab) => ({
            label: tab.label,
            href: link(`/${tab.area}`),
            current: area === tab.area,
          }))}
        />
      )}

      <main className="page">
        {error && <Notice variant="error">Deine Daten konnten nicht geladen werden.</Notice>}
        {!me && !error && <p className="muted">Lädt …</p>}

        {me && invitation && (
          <JoinOrganization
            token={invitation}
            onDone={(joined) => {
              navigate('/material')
              void reload(joined)
            }}
          />
        )}

        {me && !invitation && me.organizations.length === 0 && (
          <NoOrganization
            canCreate={me.can_create_organization}
            onCreate={() => setCreating(true)}
          />
        )}

        {session && !invitation && (
          <SessionProvider value={session}>
            <p className="muted context-line">
              {session.me.user.name} · {roleLabel[session.organization.role]} in „
              {session.organization.name}“
            </p>
            <Page key={session.organization.id} route={route} />
          </SessionProvider>
        )}
      </main>

      {creating && (
        <NewOrganization
          onClose={() => setCreating(false)}
          onCreated={(created) => {
            setCreating(false)
            navigate('/material')
            void reload(created.id)
          }}
        />
      )}
    </>
  )
}

/** Shows the page for a path like "/material/12". */
function Page({ route }: { route: string }) {
  if (route.startsWith('/typen')) return <MaterialTypes />
  if (route.startsWith('/import')) return <Import />
  if (route.startsWith('/auswertung')) return <Reports />
  if (route.startsWith('/team')) return <Team />
  if (route === '/material/aendern') return <BulkEdit />

  const id = Number(/^\/material\/(\d+)$/.exec(route)?.[1])
  if (id > 0) return <MaterialDetail key={id} id={id} />

  return <Materials />
}

function NoOrganization({ canCreate, onCreate }: { canCreate: boolean; onCreate: () => void }) {
  return (
    <Card title="Noch keine Organisation">
      <p className="muted">
        Du gehörst zu keiner Organisation. Lass dir von einem Admin einen Einladungslink schicken
        {canCreate ? ' oder lege eine eigene Organisation an.' : '.'}
      </p>
      {canCreate && (
        <div className="actions">
          <Button onClick={onCreate}>Organisation anlegen</Button>
        </div>
      )}
    </Card>
  )
}

interface NewOrganizationProps {
  onClose: () => void
  onCreated: (organization: UserOrganization) => void
}

function NewOrganization({ onClose, onCreated }: NewOrganizationProps) {
  const formId = useId()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(false)
    try {
      onCreated(await createOrganization(name.trim()))
    } catch {
      setError(true)
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      title="Neue Organisation"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Abbrechen
          </Button>
          <Button type="submit" form={formId} busy={busy}>
            Anlegen
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit}>
        <TextField
          label="Name"
          hint="Zum Beispiel ein Verein, eine Halle oder eine Firma. Du wirst ihr Inhaber."
          value={name}
          onChange={setName}
          minLength={2}
          maxLength={100}
          required
        />
        {error && <Notice variant="error">Die Organisation konnte nicht angelegt werden.</Notice>}
      </form>
    </Modal>
  )
}

interface JoinOrganizationProps {
  token: string
  /** Called with the joined organization, or null to just leave the page. */
  onDone: (organizationId: number | null) => void
}

/** Lets a signed-in user accept the invitation link they arrived with. */
function JoinOrganization({ token, onDone }: JoinOrganizationProps) {
  // undefined: still loading. null: the link is not valid any more.
  const [info, setInfo] = useState<InvitationInfo | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    lookupInvitation(token).then((found) => !cancelled && setInfo(found))
    return () => {
      cancelled = true
    }
  }, [token])

  async function join() {
    setBusy(true)
    setError(null)
    try {
      onDone((await acceptInvitation(token)).id)
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 409
          ? 'Du bist schon Mitglied dieser Organisation.'
          : 'Die Einladung konnte nicht angenommen werden. Vielleicht ist sie abgelaufen.',
      )
      setBusy(false)
    }
  }

  if (info === undefined) return <p className="muted">Lädt …</p>

  return (
    <Card title="Einladung">
      {info === null ? (
        <Notice variant="error">
          Diese Einladung ist nicht mehr gültig. Bitte um einen neuen Link.
        </Notice>
      ) : (
        <p>
          Du bist eingeladen, „{info.organization_name}“ als {roleLabel[info.role]} beizutreten.
        </p>
      )}
      {error && <Notice variant="error">{error}</Notice>}
      <div className="actions">
        {info && (
          <Button onClick={join} busy={busy}>
            Beitreten
          </Button>
        )}
        <Button variant="secondary" onClick={() => onDone(null)} disabled={busy}>
          {info ? 'Nicht jetzt' : 'Weiter zu RackLog'}
        </Button>
      </div>
    </Card>
  )
}
