import { Fragment, type ReactNode } from 'react'

/** " · " between the parts of a details line. */
export function joinParts(...parts: ReactNode[]): ReactNode[] {
  const kept = parts.filter((part) => part !== null && part !== undefined && part !== false && part !== '')
  return kept.map((part, index) => (
    <Fragment key={index}>
      {index > 0 && ' · '}
      {part}
    </Fragment>
  ))
}
