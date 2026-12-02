import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router'
import { doc } from 'firebase/firestore'
import { CircleCheck, Clock, Copy, MessageCircle } from 'lucide-react'
import { errorMessage } from '../../lib/firebase'
import { money } from '../../lib/format'
import { qrDataUrl } from '../../lib/qr'
import { Button, Modal, Notice, Spinner } from '../../components/ui'
import { callCourts, cDb } from './client'
import { useCustomer, useDoc } from './CustomerProvider'
import { hourRange, hoursLabel, longDate, mediumDate, whatsappUrl } from './format'
import type { Booking, CourtRequest } from './types'

const linkButton = 'inline-flex min-h-13 items-center justify-center rounded-xl bg-navy px-5 font-semibold text-beige'

/** O pedido de reserva (ou de troca): Pix para pagar e a situação ao vivo, até o MA Beach confirmar. */
export function RequestPage() {
  const { bookingId = '' } = useParams()
  const { user, loading } = useCustomer()
  const valid = /^[A-Za-z0-9]{3,40}$/.test(bookingId)
  const b = useDoc<Booking>(user && valid ? doc(cDb, 'bookings', bookingId) : null, `${user?.uid}-${bookingId}`)

  if (loading) return <Spinner />
  if (!user) return <Navigate to={`/quadras/entrar?voltar=${encodeURIComponent(`/quadras/pedido/${bookingId}`)}`} replace />
  if (valid && b.loading) return <Spinner />
  if (!b.data) return <Message title="Pedido não encontrado" text="Confira os seus horários." to="/quadras/meus" label="Ver meus horários" />
  return <RequestView b={b.data} />
}

function RequestView({ b }: { b: Booking }) {
  const { config } = useCustomer()
  const [cancelling, setCancelling] = useState(false)

  if (b.status === 'pending' && b.request) {
    return (
      <Waiting
        title="Pague o Pix para confirmar"
        slot={b}
        req={b.request}
        whatsText={`Oi! Fiz o pedido ${b.request.code} de quadra: ${b.courtName}, ${mediumDate(b.date)}, ${hourRange(b.hour, b.hours)}. Segue o comprovante do Pix de ${money(b.request.amount)}.`}
        cancelLabel="Cancelar o pedido"
        onCancel={() => setCancelling(true)}
      >
        {cancelling && <CancelPending b={b} kind="booking" onClose={() => setCancelling(false)} />}
      </Waiting>
    )
  }
  if (b.status === 'paid' && b.change) {
    const c = b.change
    return (
      <Waiting
        title="Pague a diferença para trocar"
        slot={c}
        req={c}
        before={`Hoje sua reserva está em ${b.courtName}, ${mediumDate(b.date)}, ${hourRange(b.hour, b.hours)}, e continua lá até o MA Beach confirmar a troca.`}
        whatsText={`Oi! Pedi a troca ${c.code}: de ${b.courtName} para ${c.courtName}, ${mediumDate(c.date)}, ${hourRange(c.hour, c.hours)}. Segue o comprovante do Pix de ${money(c.amount)}.`}
        cancelLabel="Desistir da troca"
        onCancel={() => setCancelling(true)}
      >
        {cancelling && <CancelPending b={b} kind="change" onClose={() => setCancelling(false)} />}
      </Waiting>
    )
  }
  if (b.status === 'paid') {
    return (
      <div className="mx-auto flex max-w-sm flex-col items-center gap-4 py-8 text-center">
        <CircleCheck className="size-16 text-success" aria-hidden />
        <h1 className="text-2xl font-bold">Reserva confirmada!</h1>
        <SlotText s={b} />
        {b.lastChangeRefused && <Notice>A troca não foi confirmada. Sua reserva continua neste horário.</Notice>}
        <Link to="/quadras/meus" className={linkButton}>
          Ver meus horários
        </Link>
      </div>
    )
  }
  const contact = config.contactWhatsapp
  if (b.status === 'refused') {
    return (
      <Message title="O pedido não foi confirmado" text={`${b.refusedReason ? `${b.refusedReason}. ` : ''}Os horários voltaram a ficar livres.`} to="/quadras" label="Escolher outro horário">
        {contact && <WhatsLink phone={contact} text="Oi! Meu pedido de quadra não foi confirmado e queria entender." label="Falar com o MA Beach" />}
      </Message>
    )
  }
  if (b.status === 'expired') return <Message title="O pedido não foi confirmado a tempo" text="O horário já passou sem a confirmação do pagamento." to="/quadras" label="Escolher outro horário" />
  return <Message title="Pedido cancelado" text="Os horários voltaram a ficar livres." to="/quadras" label="Escolher outro horário" />
}

type WaitingProps = {
  title: string
  slot: { courtName: string; date: string; hour: number; hours: number }
  req: CourtRequest
  before?: string
  whatsText: string
  cancelLabel: string
  onCancel: () => void
  children?: React.ReactNode
}

/** Esperando o MA Beach: Pix com QR e copia e cola, código do pedido e botão para mandar o comprovante. */
function Waiting({ title, slot, req, before, whatsText, cancelLabel, onCancel, children }: WaitingProps) {
  const { config } = useCustomer()
  const [qr, setQr] = useState('')
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => {
    if (req.pix) qrDataUrl(req.pix, 560).then(setQr)
  }, [req.pix])
  useEffect(() => () => clearTimeout(timer.current), [])

  async function copy() {
    try {
      await navigator.clipboard.writeText(req.pix ?? '')
      setCopied(true)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 2500)
    } catch {
      setError('Não foi possível copiar. Leia o QR code com o app do banco.')
    }
  }

  return (
    <div className="mx-auto flex max-w-sm flex-col gap-5">
      <div>
        <h1 className="text-2xl font-bold">{title}</h1>
        <p className="mt-1 flex items-center gap-2 text-muted">
          <Clock className="size-4 shrink-0" aria-hidden /> Horários guardados para você
        </p>
      </div>
      <div className="rounded-2xl bg-white p-4 ring-1 ring-line">
        <SlotText s={slot} />
        {before && <p className="mt-2 text-sm text-muted">{before}</p>}
        <dl className="mt-3 flex flex-col gap-1 border-t border-line pt-3">
          {req.creditUsed > 0 && (
            <div className="flex justify-between text-sm text-muted">
              <dt>Seu crédito</dt>
              <dd className="tabular-nums">- {money(req.creditUsed)}</dd>
            </div>
          )}
          <div className="flex items-baseline justify-between text-lg font-bold">
            <dt>A pagar</dt>
            <dd className="tabular-nums">{money(req.amount)}</dd>
          </div>
          <div className="flex justify-between text-sm text-muted">
            <dt>Código do pedido</dt>
            <dd className="font-semibold tracking-wider text-navy">{req.code}</dd>
          </div>
        </dl>
      </div>

      {req.pix ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl bg-white p-5 ring-1 ring-line">
          {qr ? <img src={qr} alt="QR code do Pix" className="size-56" width={560} height={560} /> : <Spinner label="Gerando o Pix" />}
          <p className="text-center text-sm text-muted">Abra o app do seu banco e leia o QR code, ou copie o código. O valor já vem preenchido.</p>
          <Button onClick={copy} className="w-full">
            <Copy className="size-4" aria-hidden />
            {copied ? 'Código copiado' : 'Copiar código Pix'}
          </Button>
        </div>
      ) : (
        <Notice>O MA Beach vai combinar o pagamento com você pelo WhatsApp.</Notice>
      )}

      {config.contactWhatsapp && <WhatsLink phone={config.contactWhatsapp} text={whatsText} label="Mandar o comprovante" />}
      <p className="text-center text-sm text-muted">Assim que o MA Beach conferir o pagamento, a reserva aparece confirmada aqui e em Meus horários.</p>
      {error && <Notice tone="danger">{error}</Notice>}
      <Button variant="ghost" onClick={onCancel}>
        {cancelLabel}
      </Button>
      {children}
    </div>
  )
}

/** Cancelar pedido (ou desistir da troca) antes da confirmação: se já pagou, o MA Beach confere e devolve. */
function CancelPending({ b, kind, onClose }: { b: Booking; kind: 'booking' | 'change'; onClose: () => void }) {
  const [busy, setBusy] = useState<'' | 'paid' | 'unpaid'>('')
  const [error, setError] = useState('')
  const amount = kind === 'change' ? b.change!.amount : b.request!.amount
  async function go(paid: boolean) {
    setBusy(paid ? 'paid' : 'unpaid')
    setError('')
    try {
      if (kind === 'change') await callCourts({ action: 'cancelChange', bookingId: b.id, paid })
      else await callCourts({ action: 'cancel', bookingId: b.id, refund: paid ? 'pix' : 'none' })
      onClose()
    } catch (err) {
      setError(errorMessage(err))
      setBusy('')
    }
  }
  return (
    <Modal open onClose={onClose} title={kind === 'change' ? 'Desistir da troca?' : 'Cancelar o pedido?'}>
      <div className="flex flex-col gap-4">
        <p>{kind === 'change' ? 'Sua reserva continua no horário de antes.' : 'Os horários voltam a ficar livres para outras pessoas.'}</p>
        <p className="font-semibold">Você já fez o Pix de {money(amount)}?</p>
        {error && <Notice tone="danger">{error}</Notice>}
        <Button variant="secondary" onClick={() => go(false)} busy={busy === 'unpaid'} disabled={!!busy}>
          Não, ainda não paguei
        </Button>
        <Button variant="secondary" onClick={() => go(true)} busy={busy === 'paid'} disabled={!!busy}>
          Sim, quero o dinheiro de volta
        </Button>
        <Button variant="ghost" onClick={onClose} disabled={!!busy}>
          Voltar
        </Button>
      </div>
    </Modal>
  )
}

function WhatsLink({ phone, text, label }: { phone: string; text: string; label: string }) {
  return (
    <a
      href={whatsappUrl(phone, text)}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-white px-5 font-semibold ring-1 ring-line hover:bg-beige-200"
    >
      <MessageCircle className="size-4" aria-hidden /> {label}
    </a>
  )
}

function SlotText({ s }: { s: { courtName: string; date: string; hour: number; hours: number } }) {
  return (
    <div>
      <p className="text-lg font-bold">{s.courtName}</p>
      <p className="first-letter:uppercase">{longDate(s.date)}</p>
      <p className="first-letter:uppercase">
        {hourRange(s.hour, s.hours)} <span className="text-muted">({hoursLabel(s.hours)})</span>
      </p>
    </div>
  )
}

function Message({ title, text, to, label, children }: { title: string; text: string; to: string; label: string; children?: React.ReactNode }) {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center gap-4 py-12 text-center">
      <h1 className="text-2xl font-bold">{title}</h1>
      <p className="text-muted">{text}</p>
      <Link to={to} className={linkButton}>
        {label}
      </Link>
      {children}
    </div>
  )
}
