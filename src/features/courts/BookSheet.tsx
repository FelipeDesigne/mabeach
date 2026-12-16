import { useState } from 'react'
import { useNavigate } from 'react-router'
import { Clock, Minus, Plus } from 'lucide-react'
import { errorMessage } from '../../lib/firebase'
import { money } from '../../lib/format'
import { Button, Modal, Notice } from '../../components/ui'
import { useDialogs } from '../../components/dialogs'
import { callCourts } from './client'
import { useCustomer } from './CustomerProvider'
import { CourtArt, courtMark } from './CourtArt'
import { canStillChange, isFree, slotKey, slotStart, splitPrice, type Slots } from './rules'
import { hourRange, hoursLabel, longDate } from './format'
import type { Booking, Court } from './types'

export type Pick = { court: Court; date: string; hour: number }
type SheetProps = { pick: Pick; changing: Booking | null; slots: Slots; credit: number; now: number; onClose: () => void }

/**
 * Confirmação: mostra bem a quadra, o dia e as horas antes de pedir. Sempre horas cheias, uma seguida da outra.
 * Na troca, a quantidade de horas é a mesma da reserva.
 */
export function BookSheet({ pick, changing, slots, credit, now, onClose }: SheetProps) {
  const { user, courts, config } = useCustomer()
  const navigate = useNavigate()
  const { notify } = useDialogs()
  const { court, date, hour } = pick
  // Livre para este pedido: ninguém ocupa, ou é a própria reserva que está sendo trocada.
  const freeAt = (h: number) => {
    const s = slots[slotKey(court.id, h)]
    return isFree(s) || (!!changing && s?.id === changing.id)
  }
  // Até onde dá para estender a partir da hora escolhida.
  let maxHours = 0
  while (hour + maxHours <= config.lastHour && freeAt(hour + maxHours)) maxHours++
  const [wanted, setWanted] = useState(1)
  const hours = changing ? changing.hours : Math.max(1, Math.min(wanted, maxHours))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const price = changing && changing.courtId === court.id ? changing.price : court.price * hours
  const diff = changing ? price - changing.price : price
  const { fromCredit, fromPix } = splitPrice(Math.max(0, diff), credit)
  const start = slotStart(date, hour)
  const fits = maxHours >= hours
  const pendingChange = changing?.status === 'pending'

  async function confirm() {
    if (!user) {
      const back = `${location.pathname}?${new URLSearchParams({ dia: date, quadra: court.id, hora: String(hour) })}`
      return navigate(`/quadras/entrar?voltar=${encodeURIComponent(back)}`)
    }
    setBusy(true)
    setError('')
    try {
      const slot = { courtId: court.id, date, hour }
      if (changing) {
        const out = await callCourts<{ waiting: boolean }>({ action: 'change', bookingId: changing.id, ...slot })
        if (out.waiting) return navigate(`/quadras/pedido/${changing.id}`, { replace: true })
        navigate('/quadras/meus', { replace: true })
        return notify({
          title: 'Horário trocado',
          message: `${court.name}, ${longDate(date)}, ${hourRange(hour, hours)}.${diff < 0 ? ` A diferença de ${money(-diff)} ficou de crédito para a próxima.` : ''}`,
        })
      }
      const out = await callCourts<{ bookingId: string; status: 'pending' | 'paid' }>({ action: 'book', ...slot, hours })
      if (out.status === 'pending') return navigate(`/quadras/pedido/${out.bookingId}`, { replace: true })
      navigate('/quadras/meus', { replace: true })
      await notify({ title: 'Quadra reservada', message: `${court.name}, ${longDate(date)}, ${hourRange(hour, hours)}. Pago com o seu crédito.` })
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  const row = 'flex items-baseline justify-between gap-4'
  // Depois de mandar, o próprio horário aparece como ocupado: não é erro.
  const problem = busy
    ? ''
    : start <= now
      ? 'Esse horário já passou.'
      : !fits
        ? changing
          ? `Sua reserva tem ${hoursLabel(hours)} e algum horário a partir das ${hour}h está ocupado. Escolha outro início.`
          : 'Esse horário acabou de ser reservado. Escolha outro.'
        : pendingChange && diff !== 0
          ? `Seu pedido ainda não foi confirmado: dá para reagendar só para um horário de mesmo valor (${money(changing!.price)}). Escolha outra quadra ou outro horário.`
          : ''
  const step = 'flex size-11 items-center justify-center rounded-full bg-white ring-1 ring-line disabled:opacity-40'
  const label = !user
    ? 'Entrar para reservar'
    : changing
      ? diff > 0 && !pendingChange && fromPix > 0
        ? `Pedir a troca e pagar ${money(fromPix)}`
        : 'Confirmar a troca'
      : fromPix > 0
        ? `Pedir reserva de ${money(fromPix)}`
        : 'Reservar com o meu crédito'

  return (
    <Modal open onClose={onClose} title={changing ? 'Confirmar a troca' : 'Confirmar o pedido'}>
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
          <p className="font-semibold first-letter:uppercase">{hourRange(hour, hours)}</p>
        </div>

        {!changing && (
          <div className="flex items-center justify-between gap-4 rounded-2xl bg-white p-3 ring-1 ring-line">
            <span className="font-semibold whitespace-nowrap">Quantas horas?</span>
            <span className="flex items-center gap-3">
              <button type="button" onClick={() => setWanted(hours - 1)} disabled={hours <= 1} className={step} aria-label="Menos uma hora">
                <Minus className="size-4" />
              </button>
              <span className="w-16 text-center font-bold tabular-nums" aria-live="polite">
                {hoursLabel(hours)}
              </span>
              <button type="button" onClick={() => setWanted(hours + 1)} disabled={hours >= maxHours} className={step} aria-label="Mais uma hora">
                <Plus className="size-4" />
              </button>
            </span>
          </div>
        )}
        {!changing && maxHours > 0 && hours >= maxHours && maxHours < config.lastHour - hour + 1 && (
          <p className="-mt-2 text-xs text-muted">Às {hour + maxHours}h essa quadra já está ocupada.</p>
        )}

        <dl className="flex flex-col gap-1.5 rounded-2xl bg-white p-4 text-sm ring-1 ring-line">
          <div className={row}>
            <dt className="text-muted">{changing ? 'Valor da nova quadra' : `${hoursLabel(hours)} × ${money(court.price)}`}</dt>
            <dd className="tabular-nums">{money(price)}</dd>
          </div>
          {changing && (
            <div className={row}>
              <dt className="text-muted">{pendingChange ? 'Valor do seu pedido' : 'Você já pagou'}</dt>
              <dd className="tabular-nums">- {money(changing.price)}</dd>
            </div>
          )}
          {fromCredit > 0 && !pendingChange && (
            <div className={row}>
              <dt className="text-muted">Seu crédito</dt>
              <dd className="tabular-nums">- {money(fromCredit)}</dd>
            </div>
          )}
          {changing && !pendingChange && diff < 0 && (
            <div className={row}>
              <dt className="text-muted">Fica de crédito para a próxima</dt>
              <dd className="font-semibold text-success tabular-nums">{money(-diff)}</dd>
            </div>
          )}
          <div className={`${row} mt-1 border-t border-line pt-2 text-base font-bold`}>
            <dt>{changing ? 'Diferença no Pix' : 'A pagar no Pix'}</dt>
            <dd className="tabular-nums">{money(pendingChange ? 0 : fromPix)}</dd>
          </div>
        </dl>

        <p className="text-sm text-muted">
          {changing
            ? diff > 0 && !pendingChange && fromPix > 0
              ? 'O novo horário fica guardado para você. Pague a diferença no Pix e o MA Beach confirma a troca. Até lá, sua reserva continua onde está.'
              : 'A troca é feita na hora.'
            : fromPix > 0
              ? 'Os horários ficam guardados para você e o MA Beach confirma depois de ver o comprovante.'
              : 'Seu crédito paga tudo: a reserva já sai confirmada.'}{' '}
          {canStillChange(config, start, now) &&
            `${changing ? 'Dá' : 'Depois de confirmada, dá'} para cancelar ou trocar até ${new Date(start - config.cancelLimitMin * 60000).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })} desse dia. Quem não aparece perde o horário.`}
        </p>

        {fromPix > 0 && !pendingChange && (
          <div className="flex gap-3 rounded-2xl bg-sun/30 p-4 text-sm ring-1 ring-sun">
            <Clock className="mt-0.5 size-5 shrink-0" aria-hidden />
            <p>
              <span className="font-bold">Atenção:</span> depois de pedir, você tem <span className="font-bold">{config.receiptMinutes} minutos</span> para pagar o Pix e{' '}
              <span className="font-bold">enviar o comprovante aqui no app</span>. Sem o comprovante, o pedido é cancelado e os horários voltam a ficar livres.
            </p>
          </div>
        )}
        {error && <Notice tone="danger">{error}</Notice>}
        {!error && problem && <Notice tone="danger">{problem}</Notice>}
        <Button onClick={confirm} busy={busy} disabled={!!problem} className="min-h-13 text-base">
          {label}
        </Button>
      </div>
    </Modal>
  )
}
