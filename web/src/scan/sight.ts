// What the scanner sees at the moment, for showing it on the camera image.

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { Sighting } from '../scanner'

/** A code in view, with its outline in the pixels of the video element. */
export interface Sight {
  kind: Sighting['kind']
  points: string
}

/** How long an outline stays after the code was last seen; frames in between often fail. */
const KEEP_MS = 700

/** Short text for what the scanner sees, for a hint next to the camera image. */
export const sightText: Record<Sighting['kind'], string> = {
  read: 'Gelesen',
  repeat: 'Schon erfasst',
  unreadable: 'Code erkannt – näher ran, ruhig halten',
}

/**
 * Keeps the code the scanner sees at the moment, for <SightOverlay>. Pass
 * `onSight` to startScanning() or startContinuousScanning().
 */
export function useSight(videoRef: RefObject<HTMLVideoElement | null>) {
  const [sight, setSight] = useState<Sight | null>(null)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  const onSight = useCallback(
    (sighting: Sighting | null) => {
      const video = videoRef.current
      if (!sighting || !video || !video.videoWidth || sighting.corners.length === 0) return

      // The video fills its element like object-fit: cover.
      const scale = Math.max(video.clientWidth / video.videoWidth, video.clientHeight / video.videoHeight)
      const left = (video.clientWidth - video.videoWidth * scale) / 2
      const top = (video.clientHeight - video.videoHeight * scale) / 2
      const points = sighting.corners
        .map(
          (p) =>
            `${(left + p.x * video.videoWidth * scale).toFixed(1)},${(top + p.y * video.videoHeight * scale).toFixed(1)}`,
        )
        .join(' ')

      setSight({ kind: sighting.kind, points })
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setSight(null), KEEP_MS)
    },
    [videoRef],
  )

  const clear = useCallback(() => {
    window.clearTimeout(timer.current)
    setSight(null)
  }, [])

  return { sight, onSight, clear }
}
