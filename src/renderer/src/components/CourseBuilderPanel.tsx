/**
 * COURSE BUILDER outline (#1422, #1425; epic #1421) — the left panel while a
 * teacher edits a course.
 * =============================================================================
 *
 * The lesson list: add, rename, reorder (drag, or Alt + arrow keys), hide one
 * lesson with the eye, and the green flag, "Pupils see up to here", which the
 * teacher moves on each week. Lessons after it are labelled "Coming up" rather
 * than dimmed: they are still fully editable (never grey out, Kev's rule).
 *
 * To keep the list calm, each row's grip, eye and ⋯ show only on hover, on
 * keyboard focus, while its menu is open, and always on the selected lesson.
 * Touch has no hover: tapping a row selects it, which shows its tools. A hidden
 * lesson still says so (struck-through title and the "Hidden" tag).
 *
 * The lesson itself opens in the editor area as a "lesson tab" beside the code
 * tabs (see LessonEditor).
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useCourseBuilder } from '../store/course-builder'
import { hasQuiz, newId, stepCount } from '../../../shared/course-doc'
import { courseZipName, zipCourse } from '../../../shared/course-zip'
import { pupilCopy } from '../../../shared/course-doc'
import { downloadBytes } from '../lib/course-actions'
import { useCoursePreview } from './CoursePreviewBanner'
import { CourseSettingsDialog } from './CourseSettingsDialog'
import { PublishCourseDialog } from './PublishCourseDialog'
import { IBack, ICode, ICopy, IEye, IEyeOff, IFlag, IGear, IGrip, IHat, IMore, IPencil, IPlus, IQuiz, ISend, ITrash, IZip } from './course-icons'
import './CourseBuilder.css'

/** A small menu anchored to a button; closes on Escape or a click elsewhere. */
export function PopMenu({
  anchor,
  onClose,
  children,
  width = 300
}: {
  anchor: DOMRect
  onClose: () => void
  children: ReactNode
  width?: number
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const down = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', down)
    window.addEventListener('keydown', key)
    ref.current?.querySelector<HTMLElement>('button')?.focus()
    return () => {
      window.removeEventListener('mousedown', down)
      window.removeEventListener('keydown', key)
    }
  }, [onClose])
  const left = Math.max(8, Math.min(window.innerWidth - width - 8, anchor.right - width))
  // Below the button, or above it when there isn't room (a button near the foot of the panel).
  const [top, setTop] = useState(anchor.bottom + 4)
  useLayoutEffect(() => {
    const h = ref.current?.offsetHeight ?? 0
    if (anchor.bottom + 4 + h > window.innerHeight - 8) setTop(Math.max(8, anchor.top - 4 - h))
  }, [anchor])
  return (
    <div ref={ref} className="cb-pop" role="menu" style={{ left, top, width, maxHeight: 'calc(100vh - 16px)', overflow: 'auto' }}>
      {children}
    </div>
  )
}

export function MenuItem({
  icon,
  title,
  hint,
  onClick
}: {
  icon: ReactNode
  title: string
  hint?: string
  onClick: () => void
}): JSX.Element {
  return (
    <button type="button" role="menuitem" className="cb-pop__item" onClick={onClick}>
      {icon}
      <div>
        <b>{title}</b>
        {hint && <small>{hint}</small>}
      </div>
    </button>
  )
}

function since(at: number): string {
  const d = new Date(at)
  const days = Math.floor((Date.now() - at) / 864e5)
  if (days < 1 && new Date().getDate() === d.getDate()) return 'today'
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: 'long' })
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

type Drag = { kind: 'lesson'; index: number } | { kind: 'flag' }

export function CourseBuilderPanel(): JSX.Element | null {
  const b = useCourseBuilder()
  const preview = useCoursePreview()
  const doc = b.open
  const [menu, setMenu] = useState<{ kind: 'course' | 'lesson'; id?: string; rect: DOMRect } | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [titleEdit, setTitleEdit] = useState(false)
  const [settings, setSettings] = useState(false)
  const [publish, setPublish] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const drag = useRef<Drag | null>(null)
  const [over, setOver] = useState<number | null>(null)
  const rowRefs = useRef<Record<string, HTMLLIElement | null>>({})
  const flagRef = useRef<HTMLSpanElement>(null)
  const focusAfter = useRef<string | null>(null)

  useEffect(() => {
    if (focusAfter.current) {
      const id = focusAfter.current
      focusAfter.current = null
      if (id === 'flag') flagRef.current?.focus()
      else rowRefs.current[id]?.focus()
    }
  })
  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(null), 9000)
    return () => window.clearTimeout(t)
  }, [notice])

  if (!doc) return null
  const n = doc.lessons.length
  const flagMode = doc.pupilsSee === 'flag'
  const current = Math.min(doc.current, n)

  const onPreview = (): void => {
    if (preview.start() === 'nothing-visible')
      setNotice(
        flagMode
          ? 'Pupils can’t see any lessons yet. Drag the green flag below the first lesson, or show a hidden lesson with its eye.'
          : 'Every lesson is hidden. Press a lesson’s eye to show it to pupils.'
      )
  }
  const move = (from: number, to: number): void => {
    const id = doc.lessons[from]?.id
    b.moveLesson(from, to)
    if (id) focusAfter.current = id
  }
  const dropAt = (i: number): void => {
    const d = drag.current
    drag.current = null
    setOver(null)
    if (!d) return
    if (d.kind === 'flag') b.setCurrent(i)
    else move(d.index, d.index < i ? i - 1 : i)
  }
  const rowKey = (e: React.KeyboardEvent, i: number, id: string): void => {
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      const to = e.key === 'ArrowUp' ? i - 1 : i + 1
      if (to >= 0 && to < n) move(i, to)
      return
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      const to = doc.lessons[e.key === 'ArrowUp' ? i - 1 : i + 1]
      if (to) rowRefs.current[to.id]?.focus()
      return
    }
    if (e.key === 'Enter') b.selectLesson(id)
    if (e.key === 'F2') setRenaming(id)
    if (e.key === 'Delete') b.deleteLesson(id)
  }
  const flagKey = (e: React.KeyboardEvent): void => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      b.setCurrent(Math.max(0, Math.min(n, current + (e.key === 'ArrowUp' ? -1 : 1))))
      focusAfter.current = 'flag'
    }
  }
  const download = (pupil: boolean): void => {
    setMenu(null)
    downloadBytes(zipCourse(pupil ? pupilCopy(doc) : doc, { pupil }), courseZipName(doc, pupil))
  }

  const marker = (
    <li
      key="flag"
      className={`cb-marker${over === -1 ? ' is-over' : ''}`}
      onDragOver={(e) => {
        if (drag.current?.kind === 'lesson') {
          e.preventDefault()
          setOver(-1)
        }
      }}
    >
      <span
        ref={flagRef}
        className="cb-marker__pill"
        draggable
        tabIndex={0}
        role="slider"
        aria-label="Pupils see up to here"
        aria-valuemin={0}
        aria-valuemax={n}
        aria-valuenow={current}
        aria-valuetext={current === 0 ? 'No lessons yet' : `Lessons 1 to ${current}`}
        title="Drag down when you reach the next lesson (or use the arrow keys)"
        onDragStart={(e) => {
          drag.current = { kind: 'flag' }
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/plain', 'flag')
        }}
        onDragEnd={() => {
          drag.current = null
          setOver(null)
        }}
        onKeyDown={flagKey}
      >
        <IFlag />
        Pupils see up to here
      </span>
    </li>
  )

  const rows: JSX.Element[] = []
  if (flagMode && current === 0) rows.push(marker)
  doc.lessons.forEach((l, i) => {
    const steps = stepCount(l.body)
    rows.push(
      <li
        key={l.id}
        ref={(el) => {
          rowRefs.current[l.id] = el
        }}
        className={`cb-row${b.lesson?.id === l.id ? ' is-sel' : ''}${l.hidden ? ' is-hidden' : ''}${over === i ? ' is-over' : ''}${menu?.kind === 'lesson' && menu.id === l.id ? ' is-menu' : ''}`}
        tabIndex={0}
        draggable={renaming !== l.id}
        aria-label={`Lesson ${i + 1}: ${l.title}${l.hidden ? ', hidden from pupils' : ''}`}
        onClick={() => b.selectLesson(l.id)}
        onDoubleClick={() => setRenaming(l.id)}
        onKeyDown={(e) => renaming !== l.id && rowKey(e, i, l.id)}
        onDragStart={(e) => {
          drag.current = { kind: 'lesson', index: i }
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/plain', l.title)
        }}
        onDragEnd={() => {
          drag.current = null
          setOver(null)
        }}
        onDragOver={(e) => {
          if (!drag.current) return
          e.preventDefault()
          setOver(i)
        }}
        onDrop={(e) => {
          e.preventDefault()
          dropAt(i)
        }}
      >
        <span className="cb-row__grip" title="Drag, or use Alt + arrow keys" aria-hidden="true">
          <IGrip />
        </span>
        <span className="cb-row__num">{i + 1}</span>
        <span className="cb-row__main">
          {renaming === l.id ? (
            <input
              className="cb-row__rename"
              defaultValue={l.title}
              autoFocus
              aria-label="Lesson title"
              onClick={(e) => e.stopPropagation()}
              onBlur={(e) => {
                const v = e.target.value.trim()
                if (v && v !== l.title) b.updateLesson(l.id, { title: v })
                setRenaming(null)
                focusAfter.current = l.id
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                if (e.key === 'Escape') {
                  ;(e.target as HTMLInputElement).value = l.title
                  ;(e.target as HTMLInputElement).blur()
                }
              }}
            />
          ) : (
            <span className="cb-row__t">{l.title}</span>
          )}
          <span className="cb-row__meta">
            <span>{steps === 1 ? '1 step' : `${steps} steps`}</span>
            {l.code?.trim() && (
              <span>
                <ICode />
                code
              </span>
            )}
            {hasQuiz(l.body) && (
              <span>
                <IQuiz size={12} />
                quiz
              </span>
            )}
            {l.hidden && <span className="cb-row__tag">Hidden</span>}
          </span>
        </span>
        <button
          type="button"
          className="cb-row__eye"
          title={l.hidden ? 'Show to pupils' : 'Hide from pupils'}
          aria-label={l.hidden ? `Show ${l.title} to pupils` : `Hide ${l.title} from pupils`}
          aria-pressed={!!l.hidden}
          onClick={(e) => {
            e.stopPropagation()
            b.updateLesson(l.id, { hidden: !l.hidden })
          }}
        >
          {l.hidden ? <IEyeOff /> : <IEye />}
        </button>
        <button
          type="button"
          className="cb-row__eye"
          title="More: rename, duplicate, move the flag here, delete"
          aria-label={`More for ${l.title}`}
          onClick={(e) => {
            e.stopPropagation()
            setMenu({ kind: 'lesson', id: l.id, rect: e.currentTarget.getBoundingClientRect() })
          }}
        >
          <IMore />
        </button>
      </li>
    )
    if (flagMode && i + 1 === current) {
      rows.push(marker)
      if (current < n)
        rows.push(
          <li key="later" className="cb-later" title="Pupils don’t see these yet. Drag the flag down to open the next one.">
            Coming up
          </li>
        )
    }
  })

  const published = doc.published
  const changes = doc.changes ?? 0
  const menuLesson = menu?.kind === 'lesson' ? doc.lessons.find((l) => l.id === menu.id) : undefined
  const menuIndex = menuLesson ? doc.lessons.indexOf(menuLesson) : -1

  return (
    <div className="cb-out">
      <div className="cb-out__head">
        <p className="cb-out__cap">
          <button type="button" className="cb-icon" style={{ width: 24, height: 24 }} onClick={b.closeBuilder} title="All courses" aria-label="Back to all courses">
            <IBack size={14} />
          </button>
          <IHat />
          Course builder
          {b.folded && (
            <button
              type="button"
              className="cb-btn cb-btn--ghost cb-out__unfold"
              onClick={() => b.setFolded(false)}
              title="Write with room to spare, with a live pupil preview"
            >
              Full screen
            </button>
          )}
        </p>
        <div className="cb-out__titlerow">
          {titleEdit ? (
            <input
              className="cb-out__titleinput"
              defaultValue={doc.title}
              autoFocus
              aria-label="Course title"
              onBlur={(e) => {
                const v = e.target.value.trim()
                if (v && v !== doc.title) b.update((d) => ({ ...d, title: v }))
                setTitleEdit(false)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur()
              }}
            />
          ) : (
            <h1 className="cb-out__title" title="Click to rename" onClick={() => setTitleEdit(true)}>
              {doc.title}
            </h1>
          )}
          <button type="button" className="cb-icon" title="Course settings" aria-label="Course settings" onClick={() => setSettings(true)}>
            <IGear />
          </button>
          <button
            type="button"
            className="cb-icon"
            title="More: make a copy, download a zip, delete"
            aria-label="More course actions"
            onClick={(e) => setMenu({ kind: 'course', rect: e.currentTarget.getBoundingClientRect() })}
          >
            <IMore />
          </button>
        </div>
        <div className="cb-out__acts">
          <button type="button" className="cb-btn" onClick={onPreview}>
            <IEye />
            Preview as pupil
          </button>
          <button type="button" className="cb-btn cb-btn--go" onClick={() => setPublish(true)}>
            <ISend />
            {published && changes > 0 ? 'Share changes' : 'Share with class'}
          </button>
        </div>
        <p className="cb-out__state">
          <span className={`cb-dot${published && changes === 0 ? '' : ' cb-dot--change'}`} />
          {published
            ? `Shared ${since(published.at)}${changes ? ' · changed since' : ''}`
            : 'Not shared yet'}
        </p>
      </div>
      {b.saveFailed && (
        <p className="cb-warn">This browser wouldn’t save the last change (its storage is full or switched off). Download a teacher copy from ⋯ to keep your work.</p>
      )}
      <p className="cb-out__rule">
        {flagMode
          ? 'Pupils see the lessons above the flag. Move it on each week.'
          : 'Pupils see every lesson you haven’t hidden. Course settings can open them week by week.'}
      </p>
      <ul
        className="cb-list"
        aria-label="Lessons"
        onDragOver={(e) => {
          if (drag.current) e.preventDefault()
        }}
        onDrop={(e) => {
          e.preventDefault()
          // Dropped on the flag line or below the last row: after the last lesson.
          if (over === -1 || over === null) dropAt(drag.current?.kind === 'flag' ? n : n)
        }}
      >
        {rows}
      </ul>
      <div className="cb-add">
        <button type="button" className="cb-btn" onClick={b.addLesson}>
          <IPlus />
          Add lesson
        </button>
      </div>

      {(b.undo || notice) && (
        <div className="cb-toast" role="status">
          <span>{notice ?? b.undo?.label}</span>
          {!notice && (
            <button type="button" className="cb-btn cb-btn--go" onClick={b.runUndo}>
              Undo
            </button>
          )}
          <button type="button" className="cb-icon" aria-label="Dismiss" onClick={() => (notice ? setNotice(null) : b.dismissUndo())}>
            ×
          </button>
        </div>
      )}

      {menu?.kind === 'course' && (
        <PopMenu anchor={menu.rect} onClose={() => setMenu(null)} width={320}>
          <MenuItem
            icon={<ICopy />}
            title="Make a copy"
            hint="Start a new course from this one"
            onClick={() => {
              setMenu(null)
              b.addCourse({ ...doc, id: newId(), title: `${doc.title} (copy)`, published: undefined, changes: 0, updatedAt: Date.now() })
            }}
          />
          <MenuItem icon={<IZip />} title="Download for pupils (.zip)" hint="For SharePoint or a shared drive. Pupils open it from Learn." onClick={() => download(true)} />
          <MenuItem icon={<IZip />} title="Download a teacher copy (.zip)" hint="Everything, with notes and answers. Open it here to keep editing, or keep it in Git." onClick={() => download(false)} />
          <div className="cb-pop__sep" />
          <MenuItem icon={<ITrash />} title="Delete course" hint="You can undo for a few seconds" onClick={() => { setMenu(null); b.deleteCourse(doc.id) }} />
        </PopMenu>
      )}
      {menuLesson && menu && (
        <PopMenu anchor={menu.rect} onClose={() => setMenu(null)} width={260}>
          <MenuItem icon={<IPencil />} title="Rename" onClick={() => { setMenu(null); setRenaming(menuLesson.id) }} />
          <MenuItem icon={<ICopy />} title="Duplicate" onClick={() => { setMenu(null); b.duplicateLesson(menuLesson.id) }} />
          <MenuItem icon={<IFlag />} title="Pupils see up to here" hint={`Lessons 1 to ${menuIndex + 1}`} onClick={() => { setMenu(null); if (!flagMode) b.update((d) => ({ ...d, pupilsSee: 'flag' })); b.setCurrent(menuIndex + 1) }} />
          <div className="cb-pop__sep" />
          <MenuItem icon={<ITrash />} title="Delete lesson" hint="You can undo for a few seconds" onClick={() => { setMenu(null); b.deleteLesson(menuLesson.id) }} />
        </PopMenu>
      )}
      {settings && <CourseSettingsDialog onClose={() => setSettings(false)} />}
      {publish && <PublishCourseDialog onClose={() => setPublish(false)} />}
    </div>
  )
}
