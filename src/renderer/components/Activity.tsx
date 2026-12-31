import { useState } from 'react'
import { Check, CircleDashed, CircleX, Hourglass, LoaderCircle, Minus } from 'lucide-react'
import type { StepStatus, Task } from '@shared/contracts'
import { useStore, useT } from '../store'

const icons: Record<StepStatus, typeof Check> = { pending: CircleDashed, awaiting_approval: Hourglass, running: LoaderCircle, done: Check, failed: CircleX, cancelled: Minus, skipped: Minus }

export function Activity() {
  const t = useT()
  const [tab, setTab] = useState<'tasks' | 'log'>('tasks')
  const screen = useStore((s) => s.screen)
  const vision = useStore((s) => s.settings.vision.enabled)
  const tasks = useStore((s) => s.tasks)
  const log = useStore((s) => s.log)
  const lang = useStore((s) => s.settings.uiLanguage)
  const time = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  return (
    <div className="activity">
      <figure>
        {vision && screen ? <img src={screen.dataUrl} alt={t.screen} /> : <figcaption>{vision ? t.screenWait : t.screenOff}</figcaption>}
      </figure>
      <nav role="tablist">
        <button role="tab" aria-selected={tab === 'tasks'} onClick={() => setTab('tasks')}>{t.tasksTitle}</button>
        <button role="tab" aria-selected={tab === 'log'} onClick={() => setTab('log')}>{t.log}</button>
      </nav>
      <div role="tabpanel">
        {tab === 'tasks' ? (
          tasks.length ? tasks.map((x) => <TaskView key={x.id} task={x} />) : <p className="empty">{t.noTasks}</p>
        ) : log.length ? (
          <ol className="log">
            {log.map((e) => (
              <li key={e.id} data-ok={e.ok}>
                <time dir="ltr">{time.format(e.at)}</time>
                <span dir="auto">{e.message}</span>
                {e.durationMs !== undefined && <small dir="ltr">{e.durationMs < 1000 ? `${Math.round(e.durationMs)} ms` : `${(e.durationMs / 1000).toFixed(1)} s`}</small>}
              </li>
            ))}
          </ol>
        ) : (
          <p className="empty">{t.noLog}</p>
        )}
      </div>
    </div>
  )
}

function TaskView({ task }: { task: Task }) {
  const t = useT()
  return (
    <section className="task" data-status={task.status}>
      <h3 dir="auto">{task.title}<small>{t.tasks[task.status]}</small></h3>
      <ol>
        {task.steps.map((s) => {
          const Icon = icons[s.status]
          return (
            <li key={s.id} data-status={s.status}>
              <Icon aria-label={t.steps[s.status]} />
              <span dir="auto">{s.title}{s.status === 'failed' && s.result && <em>{s.result.summary}</em>}</span>
              {s.status === 'done' && s.result?.verified && <small>{t.verified}</small>}
              {s.status === 'awaiting_approval' && <small>{t.steps.awaiting_approval}</small>}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
