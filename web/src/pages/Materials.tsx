import { GearList, GearListPlaceholder } from './gear/GearList'
import { SPLIT_QUERY, useMedia } from './gear/util'

/**
 * The gear list (#/o/:org/material). From 1200 px it is the left pane of a
 * list + detail layout; the detail route shows the same list beside it.
 */
export function Materials() {
  const split = useMedia(SPLIT_QUERY)
  if (!split) return <GearList />
  return (
    <div className="gear-split">
      <GearList split />
      <GearListPlaceholder />
    </div>
  )
}
