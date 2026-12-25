import { AppShell } from './components/AppShell'
import { BoardCaptureHost } from './components/BoardCaptureHost'
import { DeviceQueueDialog } from './components/DeviceQueueDialog'
import { PromptProvider } from './components/PromptModal'
import { SpeedHost } from './components/SpeedHost'
import { SendProjectHost } from './components/SendProjectDialog'
import { RefactorPreview } from './components/RefactorPreview'
import { HeldProjectNotice } from './components/HeldProjectNotice'
import { UpdateNotifier } from './components/UpdateNotifier'
import { WhatsNewHost } from './whatsnew/WhatsNewHost'
import { WorkspaceProvider } from './store/workspace'
import { DiagnosticsProvider } from './store/diagnostics'
import { SettingsProvider } from './store/settings'
import { ConsoleProvider } from './store/console'
import { SyncProvider } from './store/sync'
import { FileSelectionProvider } from './store/file-selection'
import { LayoutProvider } from './store/layout'
import { TutorialsProvider } from './store/tutorials'
import { SESSION } from './lib/first-minute'
import { StarterFile } from './components/StarterFile'
import { ActionRunner } from './components/ActionRunner'
import { RoleWatcher } from './components/RoleWatcher'
import { OpenFromUrl } from './code-embed/OpenFromUrl'
import { CourseBuilderProvider } from './store/course-builder'
import { CourseFromUrl } from './components/CourseFromUrl'

function App(): JSX.Element {
  return (
    <PromptProvider>
      <SettingsProvider>
        {/* The Ask AI right-pane exists on the web too since AI there is
            bring-your-own-key (#1407); the layout store maps sizes to it. */}
        {/* A brand-new user starts with the quiet first open (#1391). */}
        <LayoutProvider chatPane={false} quietStart={SESSION.firstSession}>
          <WorkspaceProvider>
            {/* What is highlighted in each half of the Files panel (#848).
                Above SyncProvider because folder sync needs the device
                selection to know where a synced folder lands. */}
            <FileSelectionProvider>
              <SyncProvider>
                <DiagnosticsProvider>
                  <ConsoleProvider>
                    <TutorialsProvider>
                    <CourseBuilderProvider>
                      <AppShell />
                      <UpdateNotifier />
                      <HeldProjectNotice />
                      {/* What's new: a card naming the new features once after
                        an update, and the full list from Help. */}
                      <WhatsNewHost />
                      {/* The board-is-busy modal (#837): renders nothing until
                        a device file operation is queued. */}
                      <DeviceQueueDialog />
                      {/* The refactoring diff preview (#634): renders nothing
                        until a refactoring is proposed from the editor. */}
                      <RefactorPreview />
                      {/* Make faster and Time this function (#1476, #1477). */}
                      <SpeedHost />
                      <SendProjectHost />
                      {/* The board the PDF export photographs when the
                        Electronics view isn't open (#1110): renders nothing
                        until an export asks for one. It belongs HERE, inside
                        the providers — a BoardPane mounted in a React root of
                        its own has no workspace and throws. */}
                      <BoardCaptureHost />
                      {/* "Open in Snakie" from a code embed or a kevsrobots
                        lesson (#1287, kevsrobots.com#581): opens the shared
                        code as a new tab — from the address bar on the web,
                        from a `snakie://open…` link on the desktop. */}
                      {/* A brand-new user's first launch opens a small program
                        that runs as it is, instead of an empty editor. Before
                        OpenFromUrl so it reads the address bar first. */}
                      <StarterFile />
                      <OpenFromUrl />
                      <CourseFromUrl />
                      {/* Does what a `snakie:` action link in Welcome or a
                        lesson says (#1392). */}
                      <ActionRunner />
                      {/* Folds the Welcome role question once the user is busy (#1393). */}
                      <RoleWatcher />
                    </CourseBuilderProvider>
                    </TutorialsProvider>
                  </ConsoleProvider>
                </DiagnosticsProvider>
              </SyncProvider>
            </FileSelectionProvider>
          </WorkspaceProvider>
        </LayoutProvider>
      </SettingsProvider>
    </PromptProvider>
  )
}

export default App
