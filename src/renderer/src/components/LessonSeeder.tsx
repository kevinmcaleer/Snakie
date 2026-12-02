/**
 * LESSON SEEDER (#479, #1416) — puts a lesson's starter code in the editor.
 * =============================================================================
 *
 * Lived inside TutorialPanel until the lessons panel (epic #1412): on a phone a
 * lesson now reads in the bottom sheet while the Learn drawer is shut, so the
 * seeding can't depend on the panel being on screen. Mounted once in the shell;
 * renders nothing.
 *
 * Opening a lesson seeds its starter `code` so the learner can press Run right
 * away — but never over work they have changed (see `seedAction`), and into the
 * SAME buffer each time rather than a fresh one per visit. A lesson may also
 * declare the `view` it is about, and opening it switches workspace.
 *
 * "Reset this lesson's code" (the lesson menu) bumps `resetNonce`; the starter
 * goes back as an editor edit, so Ctrl+Z (or the panel's Undo) brings their
 * version back.
 */
import { useCallback, useEffect, useRef } from 'react'
import { useTutorials } from '../store/tutorials'
import { useWorkspace } from '../store/workspace'
import { useWorkspaceLayout } from '../store/layout'
import { useEditorSettings } from '../store/settings'
import { lessonFileName, seedAction } from '../lib/lesson-seed'
import { lessonBoard, lessonLevel, shouldRaiseBlockLevel } from '../lib/courses'
import { setVirtualChosen } from '../lib/board-choice'
import { dispatchBlocksViewMode } from './editorBridge'
import { replaceEditorText } from './lesson-editor'

export const LESSON_LEVEL_RAISED_EVENT = 'snakie:lesson-level-raised'

export function LessonSeeder(): null {
  const { course, lessonIndex, resetNonce } = useTutorials()
  const { openBuffer, openFiles, setActive, updateContent } = useWorkspace()
  const { switchWorkspace } = useWorkspaceLayout()
  const { blockLevel, setBlockLevel } = useEditorSettings()
  const seeded = useRef<string>('')
  // Lessons whose overwrite prompt the user has already answered.
  const asked = useRef<Set<string>>(new Set())
  const lesson = course && lessonIndex >= 0 ? course.lessons[lessonIndex] : null

  /** Place a blocks lesson's starter workspace (#1016), built by the generator. */
  const seedBlocksLesson = useCallback(
    async (courseId: string, index: number, workspace: unknown, viewMode?: string): Promise<void> => {
      const name = lessonFileName(courseId, index)
      const open = openFiles.find((f) => f.name === name)
      if (open) setActive(open.id)
      else {
        try {
          const { buildBlocksDocument } = await import('../lib/blocks/starters')
          openBuffer(name, await buildBlocksDocument(workspace as never))
        } catch {
          return
        }
      }
      // The emphasis comes last: it is stored per active FILE.
      if (viewMode) dispatchBlocksViewMode(viewMode, name)
    },
    [openFiles, openBuffer, setActive]
  )

  const seedLesson = useCallback(
    (force = false): void => {
      if (!course || !lesson) return
      if (lesson.blocks) {
        void seedBlocksLesson(course.id, lessonIndex, lesson.blocks, lesson.viewMode)
        return
      }
      if (!lesson.code) return
      const name = lessonFileName(course.id, lessonIndex)
      const open = openFiles.find((f) => f.name === name)
      if (force && open) {
        setActive(open.id)
        // As an editor edit when we can, so it can be undone.
        window.setTimeout(() => {
          if (!replaceEditorText(lesson.code ?? '')) updateContent(open.id, lesson.code ?? '')
        }, 0)
        return
      }
      const key = `${course.id}#${lessonIndex}`
      const action = force
        ? 'open'
        : seedAction({ starter: lesson.code, existing: open ? open.content : null, asked: asked.current.has(key) })
      if (action === 'keep') {
        if (open) setActive(open.id)
        return
      }
      if (action === 'confirm') {
        asked.current.add(key)
        const ok = window.confirm(`"${name}" has changes you made.\n\nReplace it with this lesson's starter code?`)
        if (!ok) {
          if (open) setActive(open.id)
          return
        }
      }
      if (open) {
        updateContent(open.id, lesson.code)
        setActive(open.id)
      } else {
        openBuffer(name, lesson.code)
      }
    },
    [course, lesson, lessonIndex, openFiles, openBuffer, setActive, updateContent, seedBlocksLesson]
  )

  useEffect(() => {
    if (!course || !lesson) return
    const key = `${course.id}#${lessonIndex}`
    if (seeded.current === key) return
    seeded.current = key
    seedLesson()
    if (lesson.view) switchWorkspace(lesson.view, { carryLesson: true })
    // A lesson written for the virtual board (#1400) makes it this session's
    // choice, so its Run goes there with no "No board found" question. A real
    // board that is plugged in still comes first, and the badge still shows.
    if (lessonBoard(course, lesson) === 'virtual') setVirtualChosen(true)
    // A lesson built out of advanced blocks turns them on (#1214).
    if (shouldRaiseBlockLevel(lessonLevel(course, lesson), blockLevel)) {
      setBlockLevel('advanced')
      window.dispatchEvent(new CustomEvent(LESSON_LEVEL_RAISED_EVENT))
    }
    // `blockLevel` is deliberately absent: this runs when the LESSON changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [course, lesson, lessonIndex, seedLesson, switchWorkspace, setBlockLevel])

  // Leaving a course forgets which lesson was seeded, so reopening it seeds again.
  useEffect(() => {
    if (!course || lessonIndex < 0) seeded.current = ''
  }, [course, lessonIndex])

  const lastReset = useRef(resetNonce)
  useEffect(() => {
    if (resetNonce === lastReset.current) return
    lastReset.current = resetNonce
    seedLesson(true)
  }, [resetNonce, seedLesson])

  return null
}
