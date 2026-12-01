import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react'
import { money } from '../../lib/format'
import { Modal, Notice, Spinner } from '../../components/ui'
import { useCustomer } from './CustomerProvider'
import { BookSheet } from './BookSheet'
import { CourtCover } from './CourtArt'
import { DayStrip } from './DayStrip'
import { PERIODS, useAgenda } from './useAgenda'
import { isFree, slotKey } from './rules'
import { hourRange } from './format'
import { allPhotos, type Court } from './types'

/** Dentro da quadra: fotos para passar e os horários do dia escolhido. */
export function CourtPage() {
  const { courtId = '' } = useParams()
  const { courts, config, profile, failed } = useCustomer()
  const navigate = useNavigate()
  const { now, today, days, date, set, slots, loading, hours, myActive, others, dayFull, pick } = useAgenda(courtId)
  const court = courts.find((c) => c.id === courtId)
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [courtId])

  if (failed || !court) {
    return (
      <div className="flex flex-col items-center gap-4 py-16 text-center">
        <p className="text-muted">{failed ? 'Não foi possível carregar a quadra. Confira a internet e tente de novo.' : 'Essa quadra não está disponível.'}</p>
        <Link to="/quadras" className="inline-flex min-h-11 items-center rounded-xl bg-navy px-5 text-sm font-semibold text-beige">
          Ver as quadras
        </Link>
      </div>
    )
  }

  const slotBase = 'flex min-h-14 flex-col items-center justify-center rounded-xl text-sm'
  return (
    <div className="flex flex-col gap-4">
      <Link to="/quadras" className="inline-flex min-h-11 items-center gap-2 self-start text-sm font-semibold">
        <ArrowLeft className="size-4" aria-hidden /> Todas as quadras
      </Link>
      <div className="grid gap-6 lg:grid-cols-2 lg:items-start lg:gap-10">
        <div className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-6">
          <Gallery court={court} />
          <div className="flex items-start justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold sm:text-3xl">{court.name}</h1>
              <p className="text-muted">{court.description}</p>
            </div>
            <p className="text-right">
              <span className="block text-2xl font-bold tabular-nums">{money(court.price)}</span>
              <span className="text-sm text-muted">por hora</span>
            </p>
          </div>
        </div>

        <section aria-labelledby="horarios" className="flex min-w-0 flex-col gap-4">
          <h2 id="horarios" className="text-xl font-bold">
            Escolha o horário
          </h2>
          <DayStrip days={days} today={today} date={date} onPick={(d) => set({ dia: d, hora: null })} />
          {dayFull && (
            <Notice>
              {config.maxPerDay === 1 ? 'Você já tem um horário nesse dia' : `Você já tem ${others.length} horários nesse dia`}:{' '}
              {others.map((b) => `${b.courtName} ${hourRange(b.hour)}`).join(', ')}.{config.maxPerDay === 1 && ' Cada pessoa pode reservar 1 hora por dia.'}
            </Notice>
          )}
          {loading ? (
            <Spinner label="Carregando os horários" />
          ) : !hours.length ? (
            <p className="py-8 text-center text-muted">Os horários desse dia já acabaram.</p>
          ) : (
            PERIODS.map((p) => {
              const list = hours.filter((h) => h >= p.from && h <= p.to)
              if (!list.length) return null
              return (
                <div key={p.label}>
                  <h3 className="mb-2 text-sm font-bold">{p.label}</h3>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-3">
                    {list.map((h) => {
                      const label = `${h}h às ${h + 1}h`
                      const own = myActive.find((b) => b.courtId === court.id && b.hour === h)
                      if (own) {
                        return (
                          <button
                            key={h}
                            type="button"
                            onClick={() => navigate(own.status === 'pending' && own.paymentId ? `/quadras/pagar/${own.paymentId}` : '/quadras/meus')}
                            className={`${slotBase} bg-navy font-semibold text-beige`}
                          >
                            {label}
                            <span className="text-xs font-normal">{own.status === 'pending' ? 'Pagar' : 'Seu'}</span>
                          </button>
                        )
                      }
                      if (!isFree(slots[slotKey(court.id, h)], now)) {
                        return (
                          <span key={h} className={`${slotBase} bg-beige-200 text-muted`}>
                            {label}
                            <span className="text-xs">Ocupado</span>
                          </span>
                        )
                      }
                      return (
                        <button
                          key={h}
                          type="button"
                          disabled={dayFull}
                          onClick={() => set({ dia: date, hora: String(h) }, false)}
                          className={`${slotBase} bg-white font-semibold ring-1 ring-line transition-colors ring-inset enabled:hover:bg-navy enabled:hover:text-beige disabled:cursor-not-allowed disabled:text-muted`}
                        >
                          {label}
                          <span className="text-xs font-normal">Livre</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            })
          )}
        </section>
      </div>

      {pick && (
        <BookSheet
          key={`${pick.date}-${pick.hour}`}
          pick={pick}
          changing={null}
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

/** Fotos da quadra: passa com o dedo ou com as setas; toque para ampliar. */
function Gallery({ court }: { court: Court }) {
  const photos = allPhotos(court)
  const [at, setAt] = useState(0)
  const [zoom, setZoom] = useState<number | null>(null)
  const strip = useRef<HTMLDivElement>(null)
  const many = photos.length > 1

  const go = (i: number) => {
    const el = strip.current
    if (!el) return
    const n = (i + photos.length) % photos.length
    el.scrollTo({ left: n * el.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }
  if (!photos.length) return <CourtCover name={court.name} photoUrl={null} className="aspect-[4/3] w-full rounded-3xl" />

  const arrow = 'absolute top-1/2 hidden size-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-navy shadow sm:flex'
  return (
    <div className="flex flex-col gap-3">
      <div className="relative overflow-hidden rounded-3xl bg-sand">
        <div
          ref={strip}
          onScroll={(e) => setAt(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}
          className="flex aspect-[4/3] snap-x snap-mandatory overflow-x-auto [scrollbar-width:none]"
        >
          {photos.map((url, i) => (
            <button key={url} type="button" onClick={() => setZoom(i)} className="size-full shrink-0 snap-center" aria-label={`Ampliar a foto ${i + 1} de ${photos.length}`}>
              <img src={url} alt={`${court.name}, foto ${i + 1}`} loading={i ? 'lazy' : 'eager'} className="size-full object-cover" />
            </button>
          ))}
        </div>
        {many && (
          <>
            <button type="button" onClick={() => go(at - 1)} className={`${arrow} left-3`} aria-label="Foto anterior">
              <ChevronLeft className="size-5" />
            </button>
            <button type="button" onClick={() => go(at + 1)} className={`${arrow} right-3`} aria-label="Próxima foto">
              <ChevronRight className="size-5" />
            </button>
            <span className="absolute right-3 bottom-3 rounded-full bg-navy/85 px-3 py-1 text-xs font-semibold text-beige tabular-nums">
              {at + 1} de {photos.length}
            </span>
          </>
        )}
      </div>
      {many && (
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 py-1 [scrollbar-width:none] lg:mx-0 lg:px-1">
          {photos.map((url, i) => (
            <button
              key={url}
              type="button"
              onClick={() => go(i)}
              aria-label={`Ver a foto ${i + 1}`}
              aria-pressed={i === at}
              className={`h-16 w-20 shrink-0 overflow-hidden rounded-xl ${i === at ? 'ring-3 ring-navy' : 'opacity-70'}`}
            >
              <img src={url} alt="" loading="lazy" className="size-full object-cover" />
            </button>
          ))}
        </div>
      )}
      <Modal open={zoom !== null} onClose={() => setZoom(null)} title={court.name} wide>
        {zoom !== null && (
          <div className="flex flex-col gap-3">
            <img src={photos[zoom]} alt={`${court.name}, foto ${zoom + 1}`} className="max-h-[70dvh] w-full rounded-2xl bg-beige-200 object-contain" />
            {many && (
              <div className="flex items-center justify-between">
                <button type="button" onClick={() => setZoom((zoom - 1 + photos.length) % photos.length)} className="flex size-11 items-center justify-center rounded-full bg-white ring-1 ring-line" aria-label="Foto anterior">
                  <ChevronLeft className="size-5" />
                </button>
                <span className="text-sm text-muted tabular-nums">
                  {zoom + 1} de {photos.length}
                </span>
                <button type="button" onClick={() => setZoom((zoom + 1) % photos.length)} className="flex size-11 items-center justify-center rounded-full bg-white ring-1 ring-line" aria-label="Próxima foto">
                  <ChevronRight className="size-5" />
                </button>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
