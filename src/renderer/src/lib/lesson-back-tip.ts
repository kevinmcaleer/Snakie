/**
 * The one-time "Your output is here" tip (Kev, 2026-12-05). On a small screen
 * Run moves the sheet from the Lesson tab to the console, and the console bar
 * gets a Back to lesson button. The first time that happens a tip points at
 * the button; once it is answered (Got it, Back to lesson, or the Lesson tab)
 * it never shows again.
 */
const KEY = 'snakie.lessonBackTip.seen'

export function lessonBackTipSeen(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return true
  }
}

export function markLessonBackTipSeen(): void {
  try {
    localStorage.setItem(KEY, '1')
  } catch {
    // Private mode: the tip may show again next time, which is harmless.
  }
}
