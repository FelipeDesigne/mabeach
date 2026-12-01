import { useState } from 'react'
import { useNavigate } from 'react-router'
import { errorMessage } from '../../lib/firebase'
import { money } from '../../lib/format'
import { Button, Modal, Notice } from '../../components/ui'
import { useDialogs } from '../../components/dialogs'
import { callCourts } from './client'
import { useCustomer } from './CustomerProvider'
import { CourtArt, courtMark } from './CourtArt'
import { canStillChange, slotStart, splitPrice } from './rules'
import { hourRange, longDate } from './format'
import type { Booking, Court } from './types'

export type Pick = { court: Court; date: string; hour: number }
type SheetProps = { pick: Pick; changing: Booking | null; taken: boolean; blocked: boolean; credit: number; now: number; onClose: () => void }

/** Confirmação: mostra bem qual é a quadra, o dia e a hora antes de pagar. */
export function BookSheet({ pick, changing, taken, blocked, credit, now, onClose }: SheetProps) {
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
      const back = `${location.pathname}?${new URLSearchParams({ dia: date, quadra: court.id, hora: String(hour) })}`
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
