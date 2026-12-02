/**
 * "USE THE VIRTUAL BOARD" AS AN ACTION OF ITS OWN (#1400).
 * =============================================================================
 *
 * For a school without kit the virtual board is the lesson, not a fallback, so
 * choosing it is one named action wherever someone might look for it: the
 * Device menu, the Welcome tab and lesson
 * links (`snakie:virtual-board`). The board dialog's button does the same.
 * The command palette (#1460) is to be generated from the menu command table,
 * where this is `device.useVirtual`, so it will be listed there too.
 *
 * It is a choice the user makes on purpose, so it may leave a real board: a
 * teacher demonstrating on the projector switches over without hunting for
 * Disconnect. The choice lasts the session (`setVirtualChosen`), so the next
 * Run goes straight to the virtual board, and the Virtual badge says so.
 */
import { isVirtualPort, VIRTUAL_PORT_PATH } from '../../../shared/virtual-device'
import { setVirtualChosen } from './board-choice'

interface DeviceApi {
  getStatus: () => Promise<{ state: string; path?: string | null }>
  disconnect: () => Promise<void>
  connect: (path: string) => Promise<void>
}

/** Switch to the virtual board now. Resolves once it is connected. */
export async function switchToVirtualBoard(
  device: DeviceApi = window.api.device as unknown as DeviceApi
): Promise<void> {
  setVirtualChosen(true)
  const status = await device.getStatus()
  if (status.state === 'connected' && status.path && isVirtualPort(status.path)) return
  if (status.state === 'connected' || status.state === 'connecting') await device.disconnect()
  await device.connect(VIRTUAL_PORT_PATH)
}
