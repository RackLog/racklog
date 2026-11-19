import { link } from '../route'
import { Button, EmptyState } from '../ui'

/** The URL names an organization the user does not belong to (any more). */
export function NoAccess() {
  return (
    <EmptyState
      icon="lock"
      title="Kein Zugriff auf diese Organisation"
      action={
        <Button href={link('/organisationen')} icon="apartment">
          Meine Organisationen
        </Button>
      }
    />
  )
}

/** The role is too low for the page, e.g. a viewer opening the import. */
export function NotAllowed({ back }: { back: string }) {
  return (
    <EmptyState
      icon="lock"
      title="Dafür reicht deine Rolle nicht aus"
      action={
        <Button variant="tonal" href={back} icon="arrow-back">
          Zur Übersicht
        </Button>
      }
    />
  )
}

export function NotFound({ home = link('/') }: { home?: string }) {
  return (
    <EmptyState
      icon="search"
      title="Seite nicht gefunden"
      action={
        <Button variant="tonal" href={home} icon="home">
          Zur Startseite
        </Button>
      }
    />
  )
}
