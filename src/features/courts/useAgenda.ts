import { useMemo } from 'react'
import { useSearchParams } from 'react-router'
import { collection, doc, query, where } from 'firebase/firestore'
import { useLiveQuery, useNow } from '../../lib/data'
import { cDb } from './client'
import { useCustomer, useDoc } from './CustomerProvider'
import type { Pick } from './BookSheet'
import { addDays, dateOf, slotStart } from './rules'
import type { Booking, CourtDay } from './types'

export const PERIODS = [
  { label: 'Manhã', from: 0, to: 11 },
  { label: 'Tarde', from: 12, to: 17 },
  { label: 'Noite', from: 18, to: 23 },
]

/** Reserva ou pedido da pessoa que ocupa esta quadra nesta hora. */
export const ownAt = (list: Booking[], courtId: string, hour: number) => list.find((b) => b.courtId === courtId && hour >= b.hour && hour < b.hour + b.hours)

/** Dia escolhido, ocupação e horários. Dia, quadra e hora ficam no endereço: depois de entrar na conta, a pessoa volta para eles. */
export function useAgenda(courtId?: string) {
  const { user, config, courts, loading: authLoading } = useCustomer()
  const [params, setParams] = useSearchParams()
  const now = useNow(20000)
  const today = dateOf(now)
  const days = useMemo(() => Array.from({ length: config.windowDays + 1 }, (_, i) => addDays(today, i)), [today, config.windowDays])
  const asked = params.get('dia') ?? ''
  // Hoje já sem horários: começa em amanhã.
  const firstDay = slotStart(today, config.lastHour) <= now ? (days[1] ?? today) : today
  const date = days.includes(asked) ? asked : firstDay
  const movingId = params.get('trocar')

  const day = useDoc<CourtDay>(doc(cDb, 'courtDays', date), date)
  const mine = useLiveQuery<Booking>(user ? query(collection(cDb, 'bookings'), where('uid', '==', user.uid), where('date', '==', date)) : null, [user?.uid, date])
  const moving = useDoc<Booking>(user && movingId ? doc(cDb, 'bookings', movingId) : null, `${user?.uid}-${movingId}`)
  // Troca: reserva confirmada ou pedido ainda esperando, sem outra troca em andamento.
  const changing = movingId && moving.data && (moving.data.status === 'paid' || moving.data.status === 'pending') && !moving.data.change ? moving.data : null

  const set = (next: Record<string, string | null>, replace = true) => {
    const p = new URLSearchParams(params)
    for (const [k, v] of Object.entries(next)) {
      if (v === null) p.delete(k)
      else p.set(k, v)
    }
    setParams(p, { replace, preventScrollReset: true })
  }
  const askedHour = /^\d{1,2}$/.test(params.get('hora') ?? '') ? Number(params.get('hora')) : -1
  const askedCourt = courts.find((c) => c.id === (courtId ?? params.get('quadra')))
  const waiting = authLoading || day.loading || (!!movingId && !!user && moving.loading)
  const pick: Pick | null = askedCourt && askedHour >= 0 && !waiting ? { court: askedCourt, date, hour: askedHour } : null

  return {
    now,
    today,
    days,
    date,
    set,
    changing,
    pick,
    /** Pedidos e reservas da pessoa neste dia. */
    myActive: user ? mine.data.filter((b) => b.date === date && (b.status === 'paid' || b.status === 'pending')) : [],
    slots: day.data?.slots ?? {},
    loading: day.loading,
    hours: Array.from({ length: config.lastHour - config.firstHour + 1 }, (_, i) => config.firstHour + i).filter((h) => slotStart(date, h) > now),
  }
}
