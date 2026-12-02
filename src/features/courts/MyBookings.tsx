import { useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router'
import { collection, limit, orderBy, query, where } from 'firebase/firestore'
import { errorMessage } from '../../lib/firebase'
import { money } from '../../lib/format'
import { useLiveQuery, useNow } from '../../lib/data'
import { Badge, Button, Modal, Notice, Spinner } from '../../components/ui'
import { callCourts, cDb } from './client'
import { useCustomer } from './CustomerProvider'
import { CourtArt, courtMark } from './CourtArt'
import { canStillChange, refundPlan } from './rules'
import { hourRange, hoursLabel, longDate, mediumDate } from './format'
import type { Booking } from './types'

type Tab = 'next' | 'past' | 'cancelled'
const HOUR = 3600000
const TABS: { id: Tab; label: string; empty: string }[] = [
  { id: 'next', label: 'Próximos', empty: 'Você não tem horários marcados nem pedidos esperando.' },
  { id: 'past', label: 'Já passaram', empty: 'Os horários que já passaram aparecem aqui.' },
  { id: 'cancelled', label: 'Cancelados', empty: 'Nenhum pedido cancelado ou recusado.' },
]

/** Meus horários: próximos, anteriores e cancelados, com troca e cancelamento pela própria pessoa. */
export function MyBookings() {
  const { user, loading } = useCustomer()
  const now = useNow(20000)
  const [tab, setTab] = useState<Tab>('next')
  const [cancelling, setCancelling] = useState<Booking | null>(null)
  const list = useLiveQuery<Booking>(user ? query(collection(cDb, 'bookings'), where('uid', '==', user.uid), orderBy('startAt', 'desc'), limit(100)) : null, [user?.uid])

  if (loading) return <Spinner />
  if (!user) return <Navigate to="/quadras/entrar?voltar=/quadras/meus" replace />

  const isNext = (b: Booking) => (b.status === 'paid' && b.startAt.toMillis() + b.hours * HOUR > now) || b.status === 'pending'
  const groups: Record<Tab, Booking[]> = {
    next: list.data.filter(isNext).reverse(),
    past: list.data.filter((b) => b.status === 'paid' && !isNext(b)),
    cancelled: list.data.filter((b) => ['cancelled', 'refused', 'expired'].includes(b.status)),
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-5">
      <h1 className="text-2xl font-bold">Meus horários</h1>
      <div className="flex gap-2 overflow-x-auto [scrollbar-width:none]">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`min-h-11 shrink-0 rounded-full px-4 text-sm font-semibold whitespace-nowrap ${tab === t.id ? 'bg-navy text-beige' : 'bg-white ring-1 ring-line ring-inset'}`}
          >
            {t.label}
            {groups[t.id].length > 0 && <span className="ml-1.5 tabular-nums opacity-70">{groups[t.id].length}</span>}
          </button>
        ))}
      </div>
      {list.loading ? (
        <Spinner />
      ) : list.error ? (
        <p className="py-12 text-center text-muted">Não foi possível carregar agora. Confira a internet.</p>
      ) : !groups[tab].length ? (
        <div className="flex flex-col items-center gap-4 py-12 text-center">
          <p className="text-muted">{TABS.find((t) => t.id === tab)!.empty}</p>
          {tab === 'next' && (
            <Link to="/quadras" className="inline-flex min-h-11 items-center rounded-xl bg-navy px-5 text-sm font-semibold text-beige">
              Reservar uma quadra
            </Link>
          )}
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {groups[tab].map((b) => (
            <BookingCard key={b.id} b={b} tab={tab} now={now} onCancel={() => setCancelling(b)} />
          ))}
        </ul>
      )}
      {cancelling && <CancelSheet b={cancelling} onClose={() => setCancelling(null)} />}
    </div>
  )
}

function BookingCard({ b, tab, now, onCancel }: { b: Booking; tab: Tab; now: number; onCancel: () => void }) {
  const { config, courts } = useCustomer()
  const navigate = useNavigate()
  const coming = tab === 'next' && b.status === 'paid'
  const editable = coming && canStillChange(config, b.startAt.toMillis(), now)
  const change = () => navigate(`/quadras/horarios?trocar=${b.id}&dia=${b.date}`)
  return (
    <li className="flex flex-col gap-4 rounded-2xl bg-white p-4 ring-1 ring-line">
      <div className="flex gap-4">
        <CourtArt label={courtMark(b.courtName)} photoUrl={courts.find((c) => c.id === b.courtId)?.photoUrl} className="h-24 w-16 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-bold">{b.courtName}</p>
            {b.status === 'paid' && <Badge tone="success">Confirmado</Badge>}
            {b.status === 'pending' && <Badge tone="warning">Aguardando confirmação</Badge>}
            {b.status === 'cancelled' && <Badge>Cancelado</Badge>}
            {b.status === 'refused' && <Badge tone="danger">Não confirmado</Badge>}
            {b.status === 'expired' && <Badge>Não confirmado</Badge>}
          </div>
          <p className="mt-1 first-letter:uppercase">{longDate(b.date)}</p>
          <p className="first-letter:uppercase">
            {hourRange(b.hour, b.hours)} <span className="text-muted">({hoursLabel(b.hours)})</span>
          </p>
          <p className="mt-1 text-sm text-muted tabular-nums">{money(b.price)}</p>
        </div>
      </div>

      {b.status === 'pending' && b.request && (
        <p className={`text-sm ${b.request.receipt ? 'text-success' : 'font-semibold text-warning'}`}>
          {b.request.receipt
            ? 'Comprovante enviado. Aguardando o MA Beach confirmar.'
            : b.request.receiptDue
              ? `Envie o comprovante até ${b.request.receiptDue.toDate().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })} ou o pedido é cancelado.`
              : 'Aguardando o MA Beach combinar o pagamento.'}
        </p>
      )}
      {b.status === 'pending' && (
        <div className="grid grid-cols-2 gap-2">
          <Button onClick={() => navigate(`/quadras/pedido/${b.id}`)}>Ver o Pix</Button>
          <Button variant="secondary" onClick={change}>
            Trocar
          </Button>
        </div>
      )}
      {b.change && (
        <Notice>
          Troca para {b.change.courtName}, {mediumDate(b.change.date)}, {hourRange(b.change.hour, b.change.hours)}, esperando a confirmação da diferença.{' '}
          <Link to={`/quadras/pedido/${b.id}`} className="font-semibold underline underline-offset-4">
            Ver o Pix
          </Link>
        </Notice>
      )}
      {editable && !b.change && (
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={change}>
            Trocar
          </Button>
          <Button variant="danger" onClick={onCancel}>
            Cancelar
          </Button>
        </div>
      )}
      {coming && !editable && <p className="text-sm text-muted">O prazo para cancelar ou trocar já passou.</p>}
      {b.status === 'refused' && <p className="text-sm text-muted">{b.refusedReason ? `${b.refusedReason}.` : 'O MA Beach não confirmou este pedido.'}</p>}
      {b.status === 'expired' && (
        <p className="text-sm text-muted">
          {b.expiredReason === 'no_receipt' ? 'Cancelado: o comprovante não foi enviado no prazo.' : 'O horário passou sem a confirmação do pagamento.'}{' '}
          {b.expiredReason === 'no_receipt' && !b.refund && (
            <Link to={`/quadras/pedido/${b.id}`} className="font-semibold underline underline-offset-4">
              Já tinha pago?
            </Link>
          )}
        </p>
      )}
      {b.refund && (b.refund.pix > 0 || b.refund.credit > 0 || b.cancelledBy === 'staff') && (
        <p className="text-sm text-muted">
          {b.cancelledBy === 'staff' && 'Cancelado pelo MA Beach. '}
          {b.refund.pix > 0 &&
            (b.refund.notReceived
              ? 'O MA Beach não encontrou o seu Pix. Fale com eles. '
              : b.refund.pixDone
                ? `${money(b.refund.pix)} devolvidos por Pix. `
                : `${money(b.refund.pix)} voltando por Pix: o MA Beach faz a devolução. `)}
          {b.refund.credit > 0 && `${money(b.refund.credit)} em crédito.`}
        </p>
      )}
    </li>
  )
}

/** Cancelar uma reserva confirmada: Pix de volta (o MA Beach devolve) ou crédito na hora. */
function CancelSheet({ b, onClose }: { b: Booking; onClose: () => void }) {
  const plan = refundPlan(b.funds, 'pix')
  const [method, setMethod] = useState<'pix' | 'credit'>(plan.pix > 0 ? 'pix' : 'credit')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function confirm() {
    setBusy(true)
    setError('')
    try {
      await callCourts({ action: 'cancel', bookingId: b.id, refund: method })
      onClose()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  const option = (m: 'pix' | 'credit', title: string, text: string) => (
    <label className={`flex cursor-pointer items-start gap-3 rounded-2xl bg-white p-4 ${method === m ? 'ring-2 ring-navy' : 'ring-1 ring-line'}`}>
      <input type="radio" name="refund" checked={method === m} onChange={() => setMethod(m)} className="mt-1 size-4 accent-navy" />
      <span>
        <span className="block font-semibold">{title}</span>
        <span className="block text-sm text-muted">{text}</span>
      </span>
    </label>
  )
  return (
    <Modal open onClose={onClose} title="Cancelar o horário">
      <div className="flex flex-col gap-4">
        <p>
          {b.courtName}, {longDate(b.date)}, {hourRange(b.hour, b.hours)}.
        </p>
        {plan.pix > 0 &&
          option(
            'pix',
            `Receber ${money(plan.pix)} de volta no Pix`,
            `O MA Beach devolve para a conta que pagou.${plan.credit > 0 ? ` Os ${money(plan.credit)} que você usou de crédito voltam como crédito.` : ''}`,
          )}
        {option('credit', `Deixar ${money(b.price)} de crédito`, 'Fica na sua conta na hora e é usado sozinho na próxima reserva.')}
        {error && <Notice tone="danger">{error}</Notice>}
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={onClose}>
            Voltar
          </Button>
          <Button variant="solidDanger" onClick={confirm} busy={busy}>
            Cancelar horário
          </Button>
        </div>
      </div>
    </Modal>
  )
}
