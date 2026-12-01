import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router'
import { doc } from 'firebase/firestore'
import { CircleCheck, Copy } from 'lucide-react'
import { errorMessage } from '../../lib/firebase'
import { countdown, money } from '../../lib/format'
import { qrDataUrl } from '../../lib/qr'
import { useNow } from '../../lib/data'
import { Button, Notice, Spinner } from '../../components/ui'
import { useDialogs } from '../../components/dialogs'
import { callCourts, cDb } from './client'
import { useCustomer, useDoc } from './CustomerProvider'
import { hourRange, longDate } from './format'
import type { Booking, Payment } from './types'

const CHECK_EVERY_MS = 15000
const linkButton = 'inline-flex min-h-13 items-center justify-center rounded-xl bg-navy px-5 font-semibold text-beige'

/** Pix da reserva (ou da diferença da troca): QR code, código para copiar e confirmação automática. */
export function PayPage() {
  const { paymentId = '' } = useParams()
  const { user, loading } = useCustomer()
  const valid = /^[A-Za-z0-9]{3,40}$/.test(paymentId)
  const pay = useDoc<Payment>(user && valid ? doc(cDb, 'payments', paymentId) : null, `${user?.uid}-${paymentId}`)
  const booking = useDoc<Booking>(pay.data ? doc(cDb, 'bookings', pay.data.bookingId) : null, pay.data?.bookingId ?? 'none')

  if (loading) return <Spinner />
  if (!user) return <Navigate to={`/quadras/entrar?voltar=${encodeURIComponent(`/quadras/pagar/${paymentId}`)}`} replace />
  if (valid && pay.loading) return <Spinner />
  if (!pay.data) return <Message title="Pagamento não encontrado" text="Confira os seus horários." to="/quadras/meus" label="Ver meus horários" />
  if (!booking.data) return <Spinner />
  return <PayView p={pay.data} b={booking.data} />
}

function PayView({ p, b }: { p: Payment; b: Booking }) {
  const { ask } = useDialogs()
  const now = useNow(1000)
  const [qr, setQr] = useState('')
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState<'' | 'simulate' | 'abandon'>('')
  const [error, setError] = useState('')
  const left = p.expiresAt.toMillis() - now
  const pending = p.status === 'pending'
  // Confirmada a troca, a própria reserva já é o novo horário.
  const target = p.kind === 'change' && pending && b.change ? b.change : b

  useEffect(() => {
    if (p.qrText) qrDataUrl(p.qrText, 560).then(setQr)
  }, [p.qrText])

  // Confere sozinho com a tela aberta e quando o tempo acaba.
  const over = left <= 0
  useEffect(() => {
    if (!pending) return
    const check = () => {
      if (document.visibilityState === 'visible') callCourts({ action: 'check', paymentId: p.id }).catch(() => undefined)
    }
    if (over) check()
    const t = setInterval(check, CHECK_EVERY_MS)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', check)
    }
  }, [pending, over, p.id])

  const copyTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(copyTimer.current), [])
  async function copy() {
    try {
      await navigator.clipboard.writeText(p.qrText ?? '')
      setCopied(true)
      clearTimeout(copyTimer.current)
      copyTimer.current = setTimeout(() => setCopied(false), 2500)
    } catch {
      setError('Não foi possível copiar. Leia o QR code com o app do banco.')
    }
  }

  async function act(action: 'simulate' | 'abandon') {
    if (action === 'abandon') {
      const ok = await ask({
        title: p.kind === 'change' ? 'Desistir da troca?' : 'Desistir da reserva?',
        message: p.kind === 'change' ? 'A sua reserva continua como estava.' : 'O horário volta a ficar livre para outras pessoas.',
        confirmLabel: 'Desistir',
        cancelLabel: 'Continuar',
        tone: 'danger',
      })
      if (!ok) return
    }
    setBusy(action)
    setError('')
    try {
      await callCourts({ action, paymentId: p.id })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy('')
    }
  }

  if (p.status === 'paid') {
    return (
      <div className="mx-auto flex max-w-sm flex-col items-center gap-4 py-8 text-center">
        <CircleCheck className="size-16 text-success" aria-hidden />
        <h1 className="text-2xl font-bold">{p.kind === 'change' ? 'Horário trocado!' : 'Quadra reservada!'}</h1>
        <SlotText s={b} />
        <p className="text-sm text-muted">Pagamento de {money(p.amount)} confirmado.</p>
        <Link to="/quadras/meus" className={linkButton}>
          Ver meus horários
        </Link>
      </div>
    )
  }
  if (p.status === 'refunded') {
    return (
      <Message
        title="O pagamento está sendo devolvido"
        text="O Pix chegou depois do prazo e não deu para confirmar o horário. O valor volta para a conta que pagou."
        to="/quadras"
        label="Escolher outro horário"
      />
    )
  }
  if (!pending) {
    const keep = p.kind === 'change'
    return (
      <Message
        title={p.status === 'expired' ? 'O tempo para pagar acabou' : keep ? 'Você desistiu da troca' : 'Você desistiu da reserva'}
        text={keep ? 'A sua reserva continua no horário de antes.' : 'O horário voltou a ficar livre. Se usou crédito, ele já voltou para a sua conta.'}
        to={keep ? '/quadras/meus' : '/quadras'}
        label={keep ? 'Ver meus horários' : 'Escolher um horário'}
      />
    )
  }

  return (
    <div className="mx-auto flex max-w-sm flex-col gap-5">
      <div>
        <h1 className="text-2xl font-bold">{p.kind === 'change' ? 'Pague a diferença no Pix' : 'Pague no Pix para reservar'}</h1>
        <p className="mt-1 text-muted">
          {over ? (
            'Conferindo o pagamento…'
          ) : (
            <>
              Horário guardado por <span className="font-bold text-navy tabular-nums">{countdown(left)}</span>
            </>
          )}
        </p>
      </div>
      <div className="rounded-2xl bg-white p-4 ring-1 ring-line">
        <SlotText s={target} />
        <p className="mt-3 flex items-baseline justify-between border-t border-line pt-3 text-lg font-bold">
          Total <span className="tabular-nums">{money(p.amount)}</span>
        </p>
      </div>
      <div className="flex flex-col items-center gap-3 rounded-2xl bg-white p-5 ring-1 ring-line">
        {qr ? <img src={qr} alt="QR code do Pix" className="size-56" width={560} height={560} /> : <Spinner label="Gerando o Pix" />}
        <p className="text-center text-sm text-muted">Abra o app do seu banco e leia o QR code, ou copie o código.</p>
        <Button onClick={copy} disabled={!p.qrText} className="w-full">
          <Copy className="size-4" aria-hidden />
          {copied ? 'Código copiado' : 'Copiar código Pix'}
        </Button>
        <p className="text-center text-sm text-muted">Pagou? A confirmação aparece aqui sozinha.</p>
      </div>
      {error && <Notice tone="danger">{error}</Notice>}
      {p.provider === 'simulated' && (
        <Button variant="secondary" onClick={() => act('simulate')} busy={busy === 'simulate'} disabled={!p.qrText}>
          Simular pagamento (teste)
        </Button>
      )}
      <Button variant="ghost" onClick={() => act('abandon')} busy={busy === 'abandon'}>
        {p.kind === 'change' ? 'Desistir da troca' : 'Desistir da reserva'}
      </Button>
    </div>
  )
}

function SlotText({ s }: { s: { courtName: string; date: string; hour: number } }) {
  return (
    <div>
      <p className="text-lg font-bold">{s.courtName}</p>
      <p className="first-letter:uppercase">{longDate(s.date)}</p>
      <p className="first-letter:uppercase">{hourRange(s.hour)}</p>
    </div>
  )
}

function Message({ title, text, to, label }: { title: string; text: string; to: string; label: string }) {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center gap-4 py-12 text-center">
      <h1 className="text-2xl font-bold">{title}</h1>
      <p className="text-muted">{text}</p>
      <Link to={to} className={linkButton}>
        {label}
      </Link>
    </div>
  )
}
