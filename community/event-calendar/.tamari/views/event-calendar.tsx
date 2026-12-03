// A ReUI event calendar (reui.io/components/event-calendar) over a sample week. The component
// lives in ui/reui/event-calendar/ (MIT, see ui/reui/LICENSE); swap sampleWeek() in _week.ts for
// your own events, and save them in onEventsChange.
import { useState } from 'react'
import { EventCalendar } from '../ui/reui/event-calendar/event-calendar'
import { EventCalendarContent } from '../ui/reui/event-calendar/event-calendar-content'
import { EventCalendarNav } from '../ui/reui/event-calendar/event-calendar-nav'
import type { CalendarEvent } from '../ui/reui/event-calendar/event-calendar-types'
import { sampleWeek } from './_week'

export const config = {
  title: 'Event calendar',
  icon: 'calendar'
} as const

export default function EventCalendarPage() {
  const [events, setEvents] = useState<CalendarEvent[]>(() => sampleWeek())
  return (
    <div className="flex h-full flex-col p-4">
      <EventCalendar events={events} onEventsChange={setEvents} defaultView="week" weekStartsOn={1} className="min-h-0 flex-1">
        <EventCalendarNav />
        <EventCalendarContent />
      </EventCalendar>
    </div>
  )
}
