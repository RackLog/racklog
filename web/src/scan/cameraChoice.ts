import { useEffect, useState } from 'react'
import { listCameras, nextCamera, rememberCamera, type Camera } from '../scanner'

/**
 * Switching between the cameras of a device with more than one. `camera` is
 * the one that is open; `onSwitch` gets the device ID to open next, which is
 * also remembered on this device.
 */
export function useCameraSwitch(camera: Camera | null, onSwitch: (deviceId: string) => void) {
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([])

  // The list is complete only once a camera is allowed, so read it then.
  useEffect(() => {
    if (!camera) return
    let cancelled = false
    void listCameras().then((list) => !cancelled && setCameras(list))
    return () => {
      cancelled = true
    }
  }, [camera])

  const next = nextCamera(cameras, camera?.deviceId ?? null)
  return {
    canSwitch: next !== null,
    switchCamera: () => {
      if (!next) return
      rememberCamera(next)
      onSwitch(next)
    },
  }
}
