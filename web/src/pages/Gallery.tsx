import { useState, type ReactNode } from 'react'
import {
  applyTheme,
  Avatar,
  Badge,
  Button,
  ButtonGroup,
  Card,
  Checkbox,
  Chip,
  ColorPicker,
  ConfirmDialog,
  DEFAULT_SEED,
  Divider,
  EmptyState,
  Fab,
  Icon,
  IconButton,
  iconPaths,
  List,
  ListItem,
  LoadingIndicator,
  Menu,
  Modal,
  NavigationBar,
  NavigationRail,
  Notice,
  PageHeader,
  Progress,
  SelectField,
  Skeleton,
  StatCard,
  Switch,
  Tabs,
  TextField,
  TopAppBar,
  useSnackbar,
  type ButtonSize,
  type ButtonVariant,
  type IconName,
  type NavigationItem,
} from '../ui'
import './gallery.css'

const COLOR_ROLES = [
  ['primary', 'on-primary'],
  ['primary-container', 'on-primary-container'],
  ['secondary', 'on-secondary'],
  ['secondary-container', 'on-secondary-container'],
  ['tertiary', 'on-tertiary'],
  ['tertiary-container', 'on-tertiary-container'],
  ['error', 'on-error'],
  ['error-container', 'on-error-container'],
  ['success-container', 'on-success-container'],
  ['warning-container', 'on-warning-container'],
  ['surface', 'on-surface'],
  ['surface-dim', 'on-surface'],
  ['surface-bright', 'on-surface'],
  ['surface-container-lowest', 'on-surface'],
  ['surface-container-low', 'on-surface'],
  ['surface-container', 'on-surface'],
  ['surface-container-high', 'on-surface'],
  ['surface-container-highest', 'on-surface-variant'],
  ['inverse-surface', 'inverse-on-surface'],
  ['outline', 'surface'],
  ['outline-variant', 'on-surface'],
] as const

const TYPE_ROLES = ['display', 'headline', 'title', 'body', 'label'] as const
const TYPE_SIZES = ['large', 'medium', 'small'] as const
const SHAPES = ['xs', 'sm', 'md', 'lg', 'lg-inc', 'xl', 'xl-inc', 'xxl', 'full'] as const
const VARIANTS: ButtonVariant[] = ['filled', 'tonal', 'outlined', 'text', 'elevated', 'error']
const SIZES: ButtonSize[] = ['xs', 'sm', 'md', 'lg', 'xl']
const SEEDS = [DEFAULT_SEED, '#6750a4', '#b3261e', '#e8a33d', '#1e88e5', '#386a20']

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="gallery-section" id={id} aria-labelledby={`${id}-title`}>
      <h2 className="gallery-section-title" id={`${id}-title`}>
        {title}
      </h2>
      {children}
    </section>
  )
}

function Row({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div className="gallery-row">
      {label && <span className="gallery-row-label">{label}</span>}
      <div className="gallery-row-items">{children}</div>
    </div>
  )
}

/**
 * Every component of src/ui in its variants. Only reachable by typing
 * #/_ui; it is the visual reference for the redesign.
 */
export function Gallery() {
  const snackbar = useSnackbar()
  const [seed, setSeed] = useState(DEFAULT_SEED)
  const [segment, setSegment] = useState<'day' | 'week' | 'month'>('week')
  const [filters, setFilters] = useState({ overdue: true, inactive: false })
  const [text, setText] = useState('')
  const [select, setSelect] = useState<string | null>('b')
  const [checked, setChecked] = useState(true)
  const [switched, setSwitched] = useState(true)
  const [modal, setModal] = useState<'dialog' | 'wide' | 'confirm' | null>(null)
  const [nav, setNav] = useState('material')
  const [toggled, setToggled] = useState(true)
  const [pickedColor, setPickedColor] = useState('#1e5aa8')

  function theme(next: string) {
    setSeed(next)
    applyTheme(next)
  }

  const navItems: NavigationItem[] = (
    [
      ['uebersicht', 'Übersicht', 'dashboard'],
      ['material', 'Material', 'inventory'],
      ['auswertung', 'Auswertung', 'analytics'],
      ['team', 'Team', 'group'],
    ] as [string, string, IconName][]
  ).map(([key, label, icon]) => ({
    key,
    label,
    icon,
    active: nav === key,
    onClick: () => setNav(key),
    badge: key === 'team' ? 3 : undefined,
  }))

  return (
    <div className="gallery">
      <TopAppBar
        title="Komponenten"
        leading={<IconButton icon="arrow-back" label="Zurück zur App" href="#/" />}
        trailing={
          <div className="gallery-seeds" role="group" aria-label="Farbschema">
            {SEEDS.map((s) => (
              <button
                key={s}
                type="button"
                className="gallery-seed"
                style={{ background: s }}
                aria-label={`Farbe ${s}`}
                aria-pressed={seed === s}
                onClick={() => theme(s)}
              />
            ))}
          </div>
        }
      />

      <main className="gallery-main">
        <PageHeader
          title="RackLog UI"
          subtitle="Material 3 Expressive: Tokens und Komponenten aus src/ui. Die Farben oben schalten das dynamische Farbschema um, wie eine Organisationsfarbe."
        />

        <Section id="colors" title="Farbrollen">
          <div className="gallery-swatches">
            {COLOR_ROLES.map(([bg, fg]) => (
              <div
                key={bg}
                className="gallery-swatch"
                style={{ background: `var(--md-${bg})`, color: `var(--md-${fg})` }}
              >
                {bg}
              </div>
            ))}
          </div>
        </Section>

        <Section id="type" title="Typografie">
          <div className="gallery-type">
            {TYPE_ROLES.map((role) =>
              TYPE_SIZES.map((size) => (
                <div key={`${role}-${size}`} className="gallery-type-row">
                  <span className={`md-${role}-${size}`}>
                    {role} {size}
                  </span>
                  <span className={`md-${role}-${size}-emphasized`}>emphasized</span>
                </div>
              )),
            )}
          </div>
        </Section>

        <Section id="shape" title="Formen">
          <div className="gallery-shapes">
            {SHAPES.map((shape) => (
              <div
                key={shape}
                className="gallery-shape"
                style={{ borderRadius: `var(--md-shape-${shape})` }}
              >
                {shape}
              </div>
            ))}
          </div>
        </Section>

        <Section id="buttons" title="Button">
          {VARIANTS.map((variant) => (
            <Row key={variant} label={variant}>
              <Button variant={variant}>Speichern</Button>
              <Button variant={variant} icon="add">
                Neu
              </Button>
              <Button variant={variant} busy>
                Lädt
              </Button>
              <Button variant={variant} disabled>
                Gesperrt
              </Button>
            </Row>
          ))}
          <Row label="Größen">
            {SIZES.map((size) => (
              <Button key={size} size={size} icon="qr-code-scanner">
                {size}
              </Button>
            ))}
          </Row>
          <Row label="Alt-Namen">
            <Button variant="primary">primary</Button>
            <Button variant="secondary">secondary</Button>
            <Button variant="ghost">ghost</Button>
            <Button variant="danger">danger</Button>
            <Button variant="tonal" href="#/_ui" trailingIcon="open-in-new">
              Als Link
            </Button>
          </Row>
        </Section>

        <Section id="icon-buttons" title="IconButton und Fab">
          {(['standard', 'filled', 'tonal', 'outlined'] as const).map((variant) => (
            <Row key={variant} label={variant}>
              <IconButton icon="edit" label="Bearbeiten" variant={variant} size="sm" />
              <IconButton icon="edit" label="Bearbeiten" variant={variant} />
              <IconButton icon="edit" label="Bearbeiten" variant={variant} size="lg" />
              <IconButton
                icon="flash-on"
                label="Licht"
                variant={variant}
                selected={toggled}
                onClick={() => setToggled((v) => !v)}
              />
              <IconButton icon="delete" label="Löschen" variant={variant} disabled />
            </Row>
          ))}
          <Row label="Fab">
            <Fab icon="add" label="Neu" />
            <Fab icon="qr-code-scanner" label="Scannen" extended />
            <Fab icon="edit" label="Bearbeiten" tone="secondary" />
            <Fab icon="nfc" label="NFC" tone="tertiary" />
            <Fab icon="add" label="Neu" tone="surface" />
            <Fab icon="qr-code-scanner" label="Scannen" size="lg" />
          </Row>
        </Section>

        <Section id="groups" title="ButtonGroup und Chip">
          <Row label="Segmentiert">
            <ButtonGroup
              label="Zeitraum"
              options={[
                { value: 'day', label: 'Tag' },
                { value: 'week', label: 'Woche' },
                { value: 'month', label: 'Monat' },
              ]}
              value={segment}
              onChange={setSegment}
            />
            <ButtonGroup
              label="Zeitraum klein"
              size="sm"
              variant="standard"
              options={[
                { value: 'day', label: 'Tag', icon: 'event' },
                { value: 'week', label: 'Woche', icon: 'calendar-month' },
                { value: 'month', label: 'Monat', icon: 'history' },
              ]}
              value={segment}
              onChange={setSegment}
            />
          </Row>
          <Row label="Gruppe">
            <ButtonGroup label="Aktionen" variant="standard">
              <Button variant="tonal" icon="edit">
                Bearbeiten
              </Button>
              <Button variant="outlined" icon="link">
                Verknüpfen
              </Button>
              <Button variant="text" icon="delete">
                Löschen
              </Button>
            </ButtonGroup>
          </Row>
          <Row label="Chips">
            <Chip
              variant="filter"
              label="Überfällig"
              selected={filters.overdue}
              onClick={() => setFilters((f) => ({ ...f, overdue: !f.overdue }))}
            />
            <Chip
              variant="filter"
              label="Inaktiv"
              selected={filters.inactive}
              onClick={() => setFilters((f) => ({ ...f, inactive: !f.inactive }))}
            />
            <Chip label="Katalog" icon="library-add" onClick={() => snackbar.show('Assist-Chip')} />
            <Chip label="Handbuch" icon="menu-book" href="#/_ui" />
          </Row>
        </Section>

        <Section id="fields" title="Felder">
          <div className="gallery-grid">
            <TextField label="Bezeichnung" value={text} onChange={setText} hint="Hilfetext" />
            <TextField label="Suche" icon="search" placeholder="Tag-ID …" value={text} onChange={setText} />
            <TextField label="Mit Fehler" value="x" onChange={() => undefined} error="Mindestens 2 Zeichen." />
            <TextField label="Gesperrt" value="nur lesen" onChange={() => undefined} disabled />
            <TextField label="Datum" type="date" value="2026-11-17" onChange={() => undefined} />
            <SelectField
              label="Auswahl"
              options={[
                { value: 'a', label: 'Karabiner' },
                { value: 'b', label: 'Gurt' },
                { value: 'c', label: 'Helm' },
              ]}
              value={select}
              onChange={setSelect}
            />
          </div>
          <Row>
            <Checkbox label="Nur überfällige" checked={checked} onChange={setChecked} />
            <Checkbox label="Gesperrt" checked={false} onChange={() => undefined} disabled />
          </Row>
          <Switch
            label="Erinnerungen"
            hint="Bei fälligen Prüfungen benachrichtigen"
            checked={switched}
            onChange={setSwitched}
          />
          <Switch label="Gesperrt" checked={false} onChange={() => undefined} disabled />
        </Section>

        <Section id="containers" title="Card, List, Notice, Badge">
          <div className="gallery-grid">
            <Card title="Filled" subtitle="Standard" actions={<IconButton icon="more-vert" label="Mehr" />}>
              <p>Tonale Fläche statt Rahmen.</p>
            </Card>
            <Card title="Elevated" variant="elevated">
              <p>Mit Schatten.</p>
            </Card>
            <Card title="Outlined" variant="outlined">
              <p>Für tonale Hintergründe.</p>
            </Card>
          </div>
          <Card title="Liste">
            <List>
              <ListItem
                title="HMS-Karabiner 1"
                detail="Karabiner · geprüft 17.03.2026"
                href="#/_ui"
                leading={<Avatar name="HMS Karabiner" shape="square" decorative />}
              />
              <ListItem
                title={
                  <>
                    Gurt 4 <Badge variant="danger">Überfällig</Badge>
                  </>
                }
                detail="Gurt · geprüft 02.01.2025"
                href="#/_ui"
              />
              <ListItem
                title="Mit Aktionen"
                detail="Zweite Zeile"
                actions={
                  <>
                    <IconButton icon="edit" label="Bearbeiten" />
                    <IconButton icon="delete" label="Löschen" />
                  </>
                }
              />
            </List>
          </Card>
          <List variant="plain">
            <ListItem title="Plain-Liste" detail="ohne Container" leading={<Icon name="info" />} />
            <ListItem title="Zweiter Eintrag" leading={<Icon name="history" />} />
          </List>
          <Notice>Info: Hinweis innerhalb der Seite.</Notice>
          <Notice variant="success">Gespeichert.</Notice>
          <Notice variant="warning">Ausgesondertes Material wird deaktiviert.</Notice>
          <Notice variant="error">Das Material konnte nicht geladen werden.</Notice>
          <Row label="Badge">
            <Badge>Inaktiv</Badge>
            <Badge variant="primary">Inhaber</Badge>
            <Badge variant="success" icon="check">
              Bestanden
            </Badge>
            <Badge variant="warning">Bald fällig</Badge>
            <Badge variant="danger" icon="warning">
              Überfällig
            </Badge>
          </Row>
          <Divider />
          <Row label="Avatar">
            <Avatar name="Maria Nord" size="sm" />
            <Avatar name="Maria Nord" />
            <Avatar name="Jonas Berg" size="lg" />
            <Avatar name="Alpenverein Sektion" size="xl" shape="square" color="#6750a4" />
            <Avatar name="Kletterhalle" shape="square" color="#e8a33d" />
            <Avatar name="Höhenrettung" shape="square" size="lg" />
          </Row>
        </Section>

        <Section id="overlays" title="Menu, Modal, Snackbar">
          <Row>
            <Menu
              label="Beispielmenü"
              header={<strong>Kopfzeile</strong>}
              items={[
                { heading: 'Gruppe' },
                { key: 'a', label: 'Ausgewählt', supporting: 'Zweite Zeile', selected: true },
                { key: 'b', label: 'Nicht ausgewählt', selected: false },
                'divider',
                { key: 'c', label: 'Bearbeiten', icon: 'edit', onSelect: () => snackbar.show('Bearbeiten') },
                { key: 'd', label: 'Gesperrt', icon: 'lock', disabled: true },
                { key: 'e', label: 'Löschen', icon: 'delete', danger: true },
              ]}
              trigger={(props) => (
                <Button variant="tonal" trailingIcon="expand-more" {...props}>
                  Menü
                </Button>
              )}
            />
            <Button variant="outlined" onClick={() => setModal('dialog')}>
              Dialog
            </Button>
            <Button variant="outlined" onClick={() => setModal('wide')}>
              Breiter Dialog
            </Button>
            <Button variant="outlined" onClick={() => setModal('confirm')}>
              Bestätigen
            </Button>
            <Button
              variant="outlined"
              onClick={() =>
                snackbar.show({
                  text: 'Material gelöscht.',
                  action: { label: 'Rückgängig', onClick: () => snackbar.show('Wiederhergestellt.') },
                })
              }
            >
              Snackbar
            </Button>
          </Row>
        </Section>

        <Section id="progress" title="Fortschritt und Platzhalter">
          <Row>
            <LoadingIndicator size={32} />
            <LoadingIndicator />
            <LoadingIndicator size={64} contained />
          </Row>
          <Progress value={0.6} label="60 Prozent" />
          <Progress label="Unbestimmt" />
          <Progress value={0.45} wavy label="Wellig" />
          <Progress wavy label="Wellig unbestimmt" />
          <Skeleton lines={3} />
          <Row>
            <Skeleton shape="circle" />
            <Skeleton shape="rect" width={200} />
          </Row>
        </Section>

        <Section id="data" title="StatCard, EmptyState, PageHeader">
          <div className="stat-grid">
            <StatCard label="Aktives Material" value={128} icon="inventory" tone="primary" href="#/_ui" />
            <StatCard label="Überfällig" value={3} icon="warning" tone="error" trend="+1 seit gestern" />
            <StatCard label="Bald fällig" value={7} icon="schedule" tone="warning" />
            <StatCard label="Prüfungen (30 Tage)" value={42} icon="fact-check" tone="success" />
            <StatCard label="Mitglieder" value={5} icon="group" />
          </div>
          <Card variant="outlined">
            <EmptyState
              icon="inventory"
              title="Noch kein Material"
              action={<Button icon="add">Neues Material</Button>}
            >
              <p>In dieser Organisation gibt es noch kein Material.</p>
            </EmptyState>
          </Card>
          <Card variant="outlined">
            <PageHeader
              title="Seitentitel"
              subtitle="Untertitel"
              back={{ href: '#/_ui', label: 'Zurück' }}
              actions={<Button icon="add">Aktion</Button>}
            />
          </Card>
        </Section>

        <Section id="color-picker" title="ColorPicker">
          <ColorPicker label="Farbe der Organisation" value={pickedColor} onChange={setPickedColor} />
          <p className="muted">Gewählt: {pickedColor || 'Standard'}</p>
        </Section>

        <Section id="navigation" title="Navigation">
          <Tabs
            label="Beispiel-Tabs"
            items={[
              { label: 'Übersicht', href: '#/_ui', current: true },
              { label: 'Prüfungen', href: '#/_ui?tab=2', current: false },
              { label: 'Dokumente', href: '#/_ui?tab=3', current: false },
            ]}
          />
          <div className="gallery-frame">
            <TopAppBar
              title="Top App Bar"
              leading={<IconButton icon="menu" label="Menü" />}
              trailing={
                <>
                  <IconButton icon="search" label="Suchen" />
                  <Avatar name="Maria Nord" size="sm" />
                </>
              }
            />
            <TopAppBar variant="large" title="Large Top App Bar" leading={<IconButton icon="arrow-back" label="Zurück" />} />
          </div>
          <div className="gallery-frame gallery-frame-nav">
            <NavigationRail
              label="Beispiel-Rail"
              fab={<Fab icon="qr-code-scanner" label="Scannen" />}
              items={navItems}
              bottom={<Avatar name="Maria Nord" />}
            />
            <div className="gallery-frame-bar">
              <NavigationBar label="Beispiel-Navigation" items={navItems} />
            </div>
          </div>
        </Section>

        <Section id="icons" title="Icons">
          <div className="gallery-icons">
            {(Object.keys(iconPaths) as IconName[]).map((name) => (
              <div key={name} className="gallery-icon">
                <Icon name={name} />
                <span>{name}</span>
              </div>
            ))}
          </div>
        </Section>
      </main>

      <Modal
        open={modal === 'dialog' || modal === 'wide'}
        wide={modal === 'wide'}
        title="Prüfung erfassen"
        onClose={() => setModal(null)}
        footer={
          <>
            <Button variant="text" onClick={() => setModal(null)}>
              Abbrechen
            </Button>
            <Button icon="check" onClick={() => setModal(null)}>
              Speichern
            </Button>
          </>
        }
      >
        <ButtonGroup
          label="Ergebnis"
          fullWidth
          options={[
            { value: 'day', label: 'Bestanden' },
            { value: 'week', label: 'Ausgesondert' },
          ]}
          value={segment === 'day' ? 'day' : 'week'}
          onChange={setSegment}
        />
        <TextField label="Datum" type="date" value="2026-11-17" onChange={() => undefined} />
        <p>Auf Telefonen erscheint der Dialog als Bottom Sheet.</p>
      </Modal>

      <ConfirmDialog
        open={modal === 'confirm'}
        title="Material löschen"
        confirmLabel="Löschen"
        danger
        onConfirm={() => setModal(null)}
        onCancel={() => setModal(null)}
      >
        „HMS 1“ wird mit seiner gesamten Prüfhistorie endgültig gelöscht.
      </ConfirmDialog>
    </div>
  )
}
