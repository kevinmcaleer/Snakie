import { useEffect } from 'react'
import { isVirtualPort } from '../../../shared/virtual-device'
import { useDeviceStatus } from '../hooks/useDeviceStatus'
import { foldRoleChoice, getRole } from '../lib/role'

/**
 * Puts the Welcome tab's role question away once the user is busy (#1393):
 * the first keystroke in the code editor, or a real board connecting. It
 * folds to one line, so it can still be answered later; nothing is chosen.
 */
export function RoleWatcher(): null {
  const status = useDeviceStatus()
  const onBoard =
    status.state === 'connected' && !!status.path && !isVirtualPort(status.path)

  useEffect(() => {
    if (onBoard) foldRoleChoice()
  }, [onBoard])

  useEffect(() => {
    if (getRole().folded) return
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null
      if (!t?.closest?.('.monaco-editor')) return
      foldRoleChoice()
      window.removeEventListener('keydown', onKey, true)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  return null
}

export default RoleWatcher
