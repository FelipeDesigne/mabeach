import { Fragment } from 'react'
import { useNavigate } from 'react-router'
import { ArrowLeftRight } from 'lucide-react'
import { money } from '../../lib/format'
import { Button, Notice, Spinner } from '../../components/ui'
import { useCustomer } from './CustomerProvider'
import { BookSheet } from './BookSheet'
import { CourtArt, courtMark } from './CourtArt'
import { DayStrip } from './DayStrip'
import { PERIODS, useAgenda } from './useAgenda'
import { isFree, slotKey } from './rules'
import { hourRange, longDate, mediumDate } from './format'

/** Todas as quadras juntas: quadras nas colunas e horas nas linhas. Com `?trocar=`, escolhe o novo horário de uma reserva. */
export function CourtsTable() {
  const { profile, config, courts, failed } = useCustomer()
  const navigate = useNavigate()
  const { now, date, set, slots, loading, myActive, others, dayFull, hours, changing, pick, days, today } = useAgenda()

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
          <h1 className="text-2xl font-bold sm:text-3xl">Todas as quadras</h1>
          <p className="mt-1 text-muted">Compare os horários livres e toque no que quiser reservar.</p>
        </div>
      )}

      <DayStrip days={days} today={today} date={date} onPick={(d) => set({ dia: d, hora: null, quadra: null })} />

      {dayFull && (
        <Notice>
          {config.maxPerDay === 1 ? 'Você já tem um horário nesse dia' : `Você já tem ${others.length} horários nesse dia`}:{' '}
          {others.map((b) => `${b.courtName} ${hourRange(b.hour)}`).join(', ')}.{config.maxPerDay === 1 && ' Cada pessoa pode reservar 1 hora por dia.'}
        </Notice>
      )}

      {loading ? (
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
                    <CourtArt label={courtMark(c.name)} photoUrl={c.photoUrl} className="h-20 w-full sm:h-28" />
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
