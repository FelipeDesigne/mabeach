import { Fragment, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { collection, doc, query, where } from 'firebase/firestore'
import { ArrowLeftRight } from 'lucide-react'
import { errorMessage } from '../../lib/firebase'
import { money } from '../../lib/format'
import { useLiveQuery, useNow } from '../../lib/data'
import { Button, Modal, Notice, Spinner } from '../../components/ui'
import { useDialogs } from '../../components/dialogs'
import { callCourts, cDb } from './client'
import { useCustomer, useDoc } from './CustomerProvider'
import { CourtArt, courtMark } from './CourtArt'
import { addDays, canStillChange, dateOf, isFree, slotKey, slotStart, splitPrice } from './rules'
import { dayMonth, hourRange, longDate, mediumDate, weekdayShort } from './format'
import type { Booking, Court, CourtDay } from './types'

type Pick = { court: Court; date: string; hour: number }
const PERIODS = [
  { label: 'Manhã', from: 0, to: 11 },
  { label: 'Tarde', from: 12, to: 17 },
  { label: 'Noite', from: 18, to: 23 },
]

/** Agenda: dias em cima, quadras nas colunas e horas nas linhas. Com `?trocar=`, escolhe o novo horário de uma reserva. */
export function CourtsPage() {
  const { user, profile, config, courts, failed, loading } = useCustomer()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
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
  const changing = movingId && moving.data?.status === 'paid' ? moving.data : null

  const set = (next: Record<string, string | null>, replace = true) => {
    const p = new URLSearchParams(params)
    for (const [k, v] of Object.entries(next)) {
      if (v === null) p.delete(k)
      else p.set(k, v)
    }
    setParams(p, { replace, preventScrollReset: true })
  }
  // O horário escolhido fica no endereço: depois de entrar na conta, a pessoa volta para ele.
  const askedHour = /^\d{1,2}$/.test(params.get('hora') ?? '') ? Number(params.get('hora')) : -1
  const askedCourt = courts.find((c) => c.id === params.get('quadra'))
  const waiting = loading || day.loading || (!!movingId && !!user && moving.loading)
  const pick: Pick | null = askedCourt && askedHour >= 0 && !waiting ? { court: askedCourt, date, hour: askedHour } : null

  const slots = day.data?.slots ?? {}
  const myActive = user ? mine.data.filter((b) => b.date === date && (b.status === 'paid' || b.status === 'pending')) : []
  const others = myActive.filter((b) => b.id !== changing?.id)
  const dayFull = others.length >= config.maxPerDay
  const hours = Array.from({ length: config.lastHour - config.firstHour + 1 }, (_, i) => config.firstHour + i).filter((h) => slotStart(date, h) > now)

  if (failed) return <p className="py-16 text-center text-muted">Não foi possível carregar os horários. Confira a internet e tente de novo.</p>
  if (!courts.length) return <p className="py-16 text-center text-muted">As quadras ainda estão sendo cadastradas.</p>

  const cell = 'flex h-12 w-full items-center justify-center rounded-xl'
  return (
    <div className="flex flex-col gap-5">
      {changing ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-sun p-4">
          <div className="flex gap-3">
            <ArrowLeftRight className="mt-0.5 size-5 shrink-0" aria-hidden />
            <div>
              <h1 className="font-bold">Escolha o novo horário</h1>
              <p className="text-sm">
                Agora está em {changing.courtName}, {mediumDate(changing.date)}, {hourRange(changing.hour)}.
              </p>
            </div>
          </div>
          <Button variant="secondary" onClick={() => navigate('/quadras/meus')}>
            Deixar como está
          </Button>
        </div>
      ) : (
        <div>
          <h1 className="text-2xl font-bold sm:text-3xl">Reserve a sua quadra</h1>
          <p className="mt-1 text-muted">Escolha o dia, a quadra e a hora. Pagou no Pix, está reservado.</p>
        </div>
      )}

      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]" role="group" aria-label="Dia">
        {days.map((d) => (
          <button
            key={d}
            type="button"
            aria-pressed={d === date}
            onClick={() => set({ dia: d, hora: null, quadra: null })}
            className={`flex min-h-16 min-w-20 shrink-0 flex-col items-center justify-center rounded-2xl px-3 transition-colors ${
              d === date ? 'bg-navy text-beige' : 'bg-white ring-1 ring-line ring-inset hover:bg-beige-200'
            }`}
          >
            <span className="text-sm font-bold capitalize">{d === today ? 'Hoje' : d === addDays(today, 1) ? 'Amanhã' : weekdayShort(d)}</span>
            <span className={`text-xs ${d === date ? 'text-beige/75' : 'text-muted'}`}>{dayMonth(d)}</span>
          </button>
        ))}
      </div>

      {dayFull && (
        <Notice>
          {config.maxPerDay === 1 ? 'Você já tem um horário nesse dia' : `Você já tem ${others.length} horários nesse dia`}:{' '}
          {others.map((b) => `${b.courtName} ${hourRange(b.hour)}`).join(', ')}.{config.maxPerDay === 1 && ' Cada pessoa pode reservar 1 hora por dia.'}
        </Notice>
      )}

      {day.loading ? (
        <Spinner label="Carregando os horários" />
      ) : !hours.length ? (
        <p className="py-12 text-center text-muted">Os horários desse dia já acabaram.</p>
      ) : (
        <div className={courts.length > 4 ? '-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0' : ''}>
          <table className="w-full table-fixed border-separate border-spacing-1.5" style={courts.length > 4 ? { minWidth: 44 + courts.length * 70 } : undefined}>
            <caption className="sr-only">Horários de {longDate(date)}</caption>
            <colgroup>
              <col style={{ width: 38 }} />
              {courts.map((c) => (
                <col key={c.id} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <td />
                {courts.map((c) => (
                  <td key={c.id}>
                    <CourtArt label={courtMark(c.name)} className="h-20 w-full sm:h-28" />
                  </td>
                ))}
              </tr>
              {/* Fica presa no topo ao rolar: a pessoa sempre vê de qual quadra é a coluna. */}
              <tr>
                <td className="sticky top-0 z-10 bg-beige shadow-[0_0_0_6px_var(--color-beige)]" />
                {courts.map((c) => (
                  <th key={c.id} scope="col" className="sticky top-0 z-10 bg-beige py-1 align-top font-normal shadow-[0_0_0_6px_var(--color-beige)]">
                    <span className="block text-xs font-bold">{c.name}</span>
                    <span className="block text-sm font-bold tabular-nums">{money(c.price)}</span>
                    <span className="block text-xs leading-tight text-muted">{c.description}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {PERIODS.map((p) => {
                const rows = hours.filter((h) => h >= p.from && h <= p.to)
                if (!rows.length) return null
                return (
                  <Fragment key={p.label}>
                    <tr>
                      <th scope="rowgroup" colSpan={courts.length + 1} className="pt-4 text-left text-sm font-bold">
                        {p.label}
                      </th>
                    </tr>
                    {rows.map((h) => (
                      <tr key={h}>
                        <th scope="row" className="text-left text-sm font-semibold tabular-nums">
                          {h}h
                        </th>
                        {courts.map((c) => {
                          const own = myActive.find((b) => b.courtId === c.id && b.hour === h)
                          if (own) {
                            return (
                              <td key={c.id}>
                                <button
                                  type="button"
                                  onClick={() => navigate(own.status === 'pending' && own.paymentId ? `/quadras/pagar/${own.paymentId}` : '/quadras/meus')}
                                  className={`${cell} bg-navy text-sm font-bold text-beige`}
                                >
                                  {own.status === 'pending' ? 'Pagar' : 'Seu'}
                                </button>
                              </td>
                            )
                          }
                          return (
                            <td key={c.id}>
                              {isFree(slots[slotKey(c.id, h)], now) ? (
                                <button
                                  type="button"
                                  disabled={dayFull}
                                  onClick={() => set({ dia: date, quadra: c.id, hora: String(h) }, false)}
                                  aria-label={`${c.name}, ${hourRange(h)}, livre, ${money(c.price)}`}
                                  className={`${cell} bg-white text-sm font-semibold ring-1 ring-line transition-colors ring-inset enabled:hover:bg-navy enabled:hover:text-beige disabled:cursor-not-allowed disabled:text-muted`}
                                >
                                  Livre
                                </button>
                              ) : (
                                <span className={`${cell} bg-beige-200 text-xs text-muted`}>Ocupado</span>
                              )}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {pick && (
        <BookSheet
          key={`${pick.court.id}-${pick.date}-${pick.hour}`}
          pick={pick}
          changing={changing}
          taken={!isFree(slots[slotKey(pick.court.id, pick.hour)], now)}
          blocked={dayFull}
          credit={profile?.credit ?? 0}
          now={now}
          onClose={() => set({ hora: null, quadra: null })}
        />
      )}
    </div>
  )
}

type SheetProps = { pick: Pick; changing: Booking | null; taken: boolean; blocked: boolean; credit: number; now: number; onClose: () => void }

/** Confirmação: mostra bem qual é a quadra, o dia e a hora antes de pagar. */
function BookSheet({ pick, changing, taken, blocked, credit, now, onClose }: SheetProps) {
  const { user, courts, config } = useCustomer()
  const navigate = useNavigate()
  const { notify } = useDialogs()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [openPayment, setOpenPayment] = useState<string | null>(null)

  const { court, date, hour } = pick
  const price = changing && changing.courtId === court.id ? changing.price : court.price
  const diff = changing ? price - changing.price : price
  const { fromCredit, fromPix } = splitPrice(Math.max(0, diff), credit)
  const start = slotStart(date, hour)
  const past = start <= now
  const limit = new Date(start - config.cancelLimitMin * 60000).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })

  async function confirm() {
    if (!user) {
      const back = `/quadras?${new URLSearchParams({ dia: date, quadra: court.id, hora: String(hour) })}`
      return navigate(`/quadras/entrar?voltar=${encodeURIComponent(back)}`)
    }
    setBusy(true)
    setError('')
    try {
      const slot = { courtId: court.id, date, hour }
      const out = await callCourts<{ paymentId: string | null }>(changing ? { action: 'change', bookingId: changing.id, ...slot } : { action: 'book', ...slot })
      if (out.paymentId) return navigate(`/quadras/pagar/${out.paymentId}`, { replace: true })
      navigate('/quadras/meus', { replace: true })
      await notify({
        title: changing ? 'Horário trocado' : 'Quadra reservada',
        message: `${court.name}, ${longDate(date)}, ${hourRange(hour)}.${changing && diff < 0 ? ` A diferença de ${money(-diff)} ficou de crédito para a próxima.` : ''}`,
      })
    } catch (err) {
      setError(errorMessage(err))
      setOpenPayment((err as { details?: { paymentId?: string } }).details?.paymentId ?? null)
      setBusy(false)
    }
  }

  const row = 'flex items-baseline justify-between gap-4'
  // Depois de mandar, o próprio horário aparece como ocupado: não é erro.
  const problem = busy ? '' : past ? 'Esse horário já passou.' : taken ? 'Esse horário acabou de ser reservado. Escolha outro.' : blocked ? 'Você já tem um horário nesse dia.' : ''
  return (
    <Modal open onClose={onClose} title={changing ? 'Confirmar a troca' : 'Confirmar a reserva'}>
      <div className="flex flex-col gap-4">
        {court.photoUrl ? (
          <CourtArt photoUrl={court.photoUrl} className="h-40 w-full" />
        ) : (
          <div className="grid auto-cols-fr grid-flow-col gap-2" aria-hidden>
            {courts.map((c) => (
              <CourtArt key={c.id} label={courtMark(c.name)} selected={c.id === court.id} className={`h-24 ${c.id === court.id ? 'ring-3 ring-navy' : ''}`} />
            ))}
          </div>
        )}
        <div>
          <p className="text-xl font-bold">{court.name}</p>
          {court.description && <p className="text-muted">{court.description}</p>}
          <p className="mt-2 font-semibold first-letter:uppercase">{longDate(date)}</p>
          <p className="font-semibold first-letter:uppercase">{hourRange(hour)}</p>
        </div>

        <dl className="flex flex-col gap-1.5 rounded-2xl bg-white p-4 text-sm ring-1 ring-line">
          <div className={row}>
            <dt className="text-muted">Valor da quadra</dt>
            <dd className="tabular-nums">{money(price)}</dd>
          </div>
          {changing && (
            <div className={row}>
              <dt className="text-muted">Você já pagou</dt>
              <dd className="tabular-nums">- {money(changing.price)}</dd>
            </div>
          )}
          {fromCredit > 0 && (
            <div className={row}>
              <dt className="text-muted">Seu crédito</dt>
              <dd className="tabular-nums">- {money(fromCredit)}</dd>
            </div>
          )}
          {changing && diff < 0 && (
            <div className={row}>
              <dt className="text-muted">Fica de crédito para a próxima</dt>
              <dd className="font-semibold text-success tabular-nums">{money(-diff)}</dd>
            </div>
          )}
          <div className={`${row} mt-1 border-t border-line pt-2 text-base font-bold`}>
            <dt>{changing && diff > 0 ? 'Diferença no Pix' : 'Total no Pix'}</dt>
            <dd className="tabular-nums">{money(fromPix)}</dd>
          </div>
        </dl>

        <p className="text-sm text-muted">
          {canStillChange(config, start, now)
            ? `Dá para cancelar ou trocar até ${limit} desse dia. Se cancelar, você escolhe receber o Pix de volta ou deixar de crédito. Quem não aparece perde o horário.`
            : 'Como falta pouco para começar, depois de reservar não dá mais para cancelar nem trocar.'}
        </p>

        {error && (
          <Notice tone="danger">
            {error}
            {openPayment && (
              <button type="button" onClick={() => navigate(`/quadras/pagar/${openPayment}`)} className="mt-2 block font-semibold underline underline-offset-4">
                Ver o pagamento em aberto
              </button>
            )}
          </Notice>
        )}
        {!error && problem && <Notice tone="danger">{problem}</Notice>}
        <Button onClick={confirm} busy={busy} disabled={!!problem} className="min-h-13 text-base">
          {!user ? 'Entrar para reservar' : fromPix > 0 ? `${changing ? 'Trocar' : 'Reservar'} e pagar ${money(fromPix)}` : changing ? 'Confirmar a troca' : 'Reservar com o meu crédito'}
        </Button>
      </div>
    </Modal>
  )
}
