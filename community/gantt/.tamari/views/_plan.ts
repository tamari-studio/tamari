// Sample plan for the gantt: a product launch in three phases, placed around `today` so it is
// always on screen. Replace it with your own rows (resources) and bars (events).
import { addDays, startOfDay } from 'date-fns'
import type { GanttEvent, GanttResource } from '../ui/reui/gantt/gantt-types'

type Task = [id: string, title: string, startDay: number, days: number, progress: number, after?: string[]]

const PHASES: { id: string; title: string; tasks: Task[] }[] = [
  {
    id: 'discover',
    title: 'Discover',
    tasks: [
      ['interviews', 'Customer interviews', -14, 7, 100],
      ['brief', 'Write the brief', -7, 3, 100, ['interviews']]
    ]
  },
  {
    id: 'build',
    title: 'Build',
    tasks: [
      ['design', 'Design', -4, 6, 70, ['brief']],
      ['backend', 'Backend', 2, 10, 20, ['design']],
      ['frontend', 'Frontend', 4, 10, 10, ['design']]
    ]
  },
  {
    id: 'launch',
    title: 'Launch',
    tasks: [
      ['beta', 'Private beta', 14, 7, 0, ['backend', 'frontend']],
      ['press', 'Press and newsletter', 19, 3, 0, ['beta']],
      ['release', 'Release', 22, 1, 0, ['press']]
    ]
  }
]

export function samplePlan(today: Date = new Date()): { resources: GanttResource[]; events: GanttEvent[] } {
  const day0 = startOfDay(today)
  const resources = PHASES.map(phase => ({ id: phase.id, title: phase.title, children: phase.tasks.map(([id, title]) => ({ id, title })) }))
  const events = PHASES.flatMap(phase =>
    phase.tasks.map(([id, title, startDay, days, progress, after]): GanttEvent => ({
      id,
      title,
      start: addDays(day0, startDay),
      end: addDays(day0, startDay + days),
      allDay: true,
      resourceId: id,
      progress,
      dependencies: after
    }))
  )
  return { resources, events }
}
