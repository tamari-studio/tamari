// A ReUI gantt (reui.io/components/gantt) over a sample launch plan. The component lives in
// ui/reui/gantt/ (MIT, see ui/reui/LICENSE); swap samplePlan() in _plan.ts for your own rows and bars.
import { useMemo } from 'react'
import { Gantt } from '../ui/reui/gantt/gantt'
import { GanttNav } from '../ui/reui/gantt/gantt-nav'
import { GanttView } from '../ui/reui/gantt/gantt-view'
import { samplePlan } from './_plan'

export const config = {
  title: 'Gantt',
  icon: 'chart'
} as const

export default function GanttPage() {
  const { resources, events } = useMemo(() => samplePlan(), [])
  return (
    <div className="flex h-full flex-col p-4">
      <Gantt defaultEvents={events} resources={resources} defaultScale="month" className="min-h-0 flex-1 text-sm">
        <GanttNav />
        <GanttView />
      </Gantt>
    </div>
  )
}
