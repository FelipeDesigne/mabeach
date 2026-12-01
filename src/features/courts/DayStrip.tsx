import { addDays } from './rules'
import { dayMonth, weekdayShort } from './format'

export function DayStrip({ days, today, date, onPick }: { days: string[]; today: string; date: string; onPick: (d: string) => void }) {
  return (
    <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]" role="group" aria-label="Dia">
      {days.map((d) => (
        <button
          key={d}
          type="button"
          aria-pressed={d === date}
          onClick={() => onPick(d)}
          className={`flex min-h-16 min-w-20 shrink-0 flex-col items-center justify-center rounded-2xl px-3 transition-colors ${
            d === date ? 'bg-navy text-beige' : 'bg-white ring-1 ring-line ring-inset hover:bg-beige-200'
          }`}
        >
          <span className="text-sm font-bold capitalize">{d === today ? 'Hoje' : d === addDays(today, 1) ? 'Amanhã' : weekdayShort(d)}</span>
          <span className={`text-xs ${d === date ? 'text-beige/75' : 'text-muted'}`}>{dayMonth(d)}</span>
        </button>
      ))}
    </div>
  )
}
