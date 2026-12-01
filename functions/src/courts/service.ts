import { HttpsError } from 'firebase-functions/v2/https'
import { logger } from 'firebase-functions/v2'
import { FieldValue, Timestamp, type DocumentReference, type Transaction } from 'firebase-admin/firestore'
import { db } from '../lib/firebase'
import {
  addDays,
  canStillChange,
  dateOf,
  DEFAULT_COURTS,
  isFree,
  isRealDate,
  refundPlan,
  slotKey,
  slotProblem,
  slotStart,
  splitPrice,
  takeFromFunds,
  type CourtsSettings,
  type Funds,
  type Slots,
} from './rules'
import { inEmulator, paymentProvider, providerByName, simulatePaid } from './provider'

/*
 * Quem escreve o quê (só o servidor):
 *   courtDays/{data}     ocupação do dia, pública e sem dados de ninguém
 *   bookings/{id}        reservas
 *   payments/{id}        cobranças Pix (`openUntil` existe só enquanto espera o pagamento)
 *   customers/{uid}      nome, celular e crédito; `customers/{uid}/credits` é o extrato
 *   refunds/{id}         devoluções por Pix (`retryAt` existe só enquanto falta devolver)
 */
type SlotRef = { courtId: string; date: string; hour: number }
type Target = SlotRef & { courtName: string; price: number }
type Change = Target & { creditUsed: number; paymentId: string }
type Booking = Target & {
  uid: string
  customerName: string
  startAt: Timestamp
  status: 'pending' | 'paid' | 'cancelled' | 'expired'
  funds: Funds
  paymentId: string | null
  change?: Change | null
}
type Payment = {
  uid: string
  bookingId: string
  kind: 'booking' | 'change'
  amount: number
  provider: string
  providerId: string | null
  status: 'pending' | 'paid' | 'expired' | 'cancelled' | 'refunded'
  expiresAt: Timestamp
}
type Customer = { name: string; phone: string; credit: number; tester?: boolean }

const MAX_REFUND_TRIES = 8
const bookings = () => db.collection('bookings')
const payments = () => db.collection('payments')
const dayRef = (date: string) => db.collection('courtDays').doc(date)
const blockRef = (date: string, key: string) => db.collection('courtBlocks').doc(`${date}_${key}`)
const customerRef = (uid: string) => db.collection('customers').doc(uid)
const stamp = () => FieldValue.serverTimestamp()

async function loadSettings(): Promise<CourtsSettings> {
  const snap = await db.doc('settings/courts').get()
  return { ...DEFAULT_COURTS, ...(snap.data() as Partial<CourtsSettings> | undefined) }
}

/** Agendamento fechado, ou pagamento ainda simulado no site de verdade: só os celulares de teste passam. */
function assertOpen(s: CourtsSettings, c: Customer) {
  if (c.tester || (inEmulator() && s.open)) return
  if (!s.open || paymentProvider().name === 'simulated') throw new HttpsError('failed-precondition', 'O agendamento das quadras ainda não está aberto.')
}

function putSlot(tx: Transaction, date: string, key: string, s: 'h' | 'b' | 'x' | null, id: string | null = null, u: number | null = null) {
  tx.set(dayRef(date), { date, slots: { [key]: s ? { s, id, u } : FieldValue.delete() } }, { merge: true })
}

/** Soma ou tira crédito e registra no extrato da pessoa. */
function moveCredit(tx: Transaction, uid: string, delta: number, reason: 'used' | 'returned' | 'cancelled' | 'change', bookingId: string) {
  if (!delta) return
  tx.update(customerRef(uid), { credit: FieldValue.increment(delta) })
  tx.create(customerRef(uid).collection('credits').doc(), { uid, delta, reason, bookingId, at: stamp() })
}

/** Cria uma devolução por Pix (processada logo depois e repetida até dar certo). */
function queueRefund(tx: Transaction, p: { paymentId: string; amount: number; uid: string; bookingId: string; customerName: string; reason: 'late' | 'cancelled' }): DocumentReference {
  const ref = db.collection('refunds').doc()
  tx.create(ref, { ...p, status: 'pending', tries: 0, retryAt: Timestamp.now(), createdAt: stamp() })
  return ref
}

async function readDay(tx: Transaction, date: string) {
  return ((await tx.get(dayRef(date))).get('slots') as Slots | undefined) ?? {}
}

/** Quantas reservas ativas a pessoa tem no dia (sem contar `exceptId`). */
async function activeOnDay(tx: Transaction, uid: string, date: string, exceptId?: string) {
  const snap = await tx.get(bookings().where('uid', '==', uid).where('date', '==', date))
  return snap.docs.filter((d) => d.id !== exceptId && ['pending', 'paid'].includes(String(d.get('status')))).length
}

/** Um pagamento em aberto por vez: ninguém guarda vários horários sem pagar. */
async function assertNoOpenPayment(tx: Transaction, uid: string) {
  const snap = await tx.get(payments().where('uid', '==', uid).where('status', '==', 'pending'))
  if (!snap.empty) {
    throw new HttpsError('failed-precondition', 'Você tem um pagamento em aberto. Pague ou desista dele antes de continuar.', { paymentId: snap.docs[0].id })
  }
}

/** Confere tudo sobre o horário pedido (dentro da transação) e devolve o destino com o preço atual. */
async function readTarget(tx: Transaction, uid: string, s: CourtsSettings, input: SlotRef, now: number, exceptId?: string) {
  const customer = (await tx.get(customerRef(uid))).data() as Customer
  assertOpen(s, customer)
  const court = await tx.get(db.collection('courts').doc(input.courtId))
  if (!court.exists || court.get('active') !== true) throw new HttpsError('not-found', 'Essa quadra não está disponível.')
  const problem = slotProblem(s, input.date, input.hour, now)
  if (problem) throw new HttpsError('failed-precondition', problem)
  const slots = await readDay(tx, input.date)
  await assertNoOpenPayment(tx, uid)
  if ((await activeOnDay(tx, uid, input.date, exceptId)) >= s.maxPerDay) {
    throw new HttpsError(
      'failed-precondition',
      s.maxPerDay === 1 ? 'Você já tem um horário nesse dia. Cada pessoa pode reservar 1 hora por dia.' : `Cada pessoa pode reservar até ${s.maxPerDay} horários por dia.`,
    )
  }
  const key = slotKey(input.courtId, input.hour)
  if (!isFree(slots[key], now)) throw new HttpsError('already-exists', 'Esse horário acabou de ser reservado por outra pessoa. Escolha outro.')
  const target: Target = { courtId: input.courtId, date: input.date, hour: input.hour, courtName: String(court.get('name')), price: Number(court.get('price')) }
  return { customer, target, key }
}

const newPayment = (uid: string, bookingId: string, kind: Payment['kind'], amount: number, provider: string, expiresAt: number) => ({
  uid,
  bookingId,
  kind,
  amount,
  provider,
  providerId: null,
  qrText: null,
  status: 'pending',
  expiresAt: Timestamp.fromMillis(expiresAt),
  openUntil: Timestamp.fromMillis(expiresAt),
  createdAt: stamp(),
})

type Charge = { amount: number; description: string; expiresAt: number } | null
const describe = (t: Target) => `${t.courtName} ${t.date} ${t.hour}h`

/** Pede o QR code ao provedor. Se falhar, solta o horário na hora. */
async function issuePix(paymentId: string, p: NonNullable<Charge>) {
  try {
    const charge = await paymentProvider().createPix({ paymentId, ...p })
    await payments().doc(paymentId).update({ providerId: charge.providerId, qrText: charge.qrText })
  } catch (err) {
    logger.error('pix_create_failed', { paymentId, err: String(err) })
    await release(paymentId, 'cancelled')
    throw new HttpsError('unavailable', 'Não foi possível gerar o Pix agora. Tente de novo em instantes.')
  }
}

// ---------- Reservar ----------

/**
 * Guarda o horário para a pessoa enquanto ela paga o Pix. Se o crédito cobrir tudo, já sai reservado.
 * Preço, crédito e prazo são calculados aqui; do app vem só a quadra, o dia e a hora.
 */
export async function book(uid: string, input: SlotRef, now = Date.now()) {
  await settleExpired(uid, now)
  const settings = await loadSettings()
  const bookingRef = bookings().doc()
  const paymentRef = payments().doc()

  const charge = await db.runTransaction(async (tx): Promise<Charge> => {
    const { customer, target, key } = await readTarget(tx, uid, settings, input, now)
    const { fromCredit, fromPix } = splitPrice(target.price, customer.credit)
    const base = {
      ...target,
      uid,
      customerName: customer.name,
      customerPhone: customer.phone,
      startAt: Timestamp.fromMillis(slotStart(target.date, target.hour)),
      funds: { credit: fromCredit, pix: [] },
      change: null,
      createdAt: stamp(),
    }
    moveCredit(tx, uid, -fromCredit, 'used', bookingRef.id)
    if (!fromPix) {
      tx.create(bookingRef, { ...base, status: 'paid', paidAt: stamp(), paymentId: null })
      putSlot(tx, target.date, key, 'b', bookingRef.id)
      return null
    }
    const expiresAt = now + settings.holdMin * 60000
    tx.create(bookingRef, { ...base, status: 'pending', paymentId: paymentRef.id })
    tx.create(paymentRef, newPayment(uid, bookingRef.id, 'booking', fromPix, paymentProvider().name, expiresAt))
    putSlot(tx, target.date, key, 'h', bookingRef.id, expiresAt)
    return { amount: fromPix, description: describe(target), expiresAt }
  })
  if (!charge) return { bookingId: bookingRef.id, paymentId: null }
  await issuePix(paymentRef.id, charge)
  return { bookingId: bookingRef.id, paymentId: paymentRef.id }
}

// ---------- Trocar ----------

const tooLate = (s: CourtsSettings) => `Só dá para cancelar ou trocar até ${s.cancelLimitMin === 60 ? '1 hora' : `${s.cancelLimitMin} minutos`} antes.`

/**
 * Troca quadra, dia ou hora. Quadra mais cara: paga só a diferença. Mais barata: a diferença vira crédito.
 * Mesma quadra: mantém o valor já pago.
 */
export async function change(uid: string, bookingId: string, input: SlotRef, now = Date.now()) {
  await settleExpired(uid, now)
  const settings = await loadSettings()
  const ref = bookings().doc(bookingId)
  const paymentRef = payments().doc()

  const charge = await db.runTransaction(async (tx): Promise<Charge> => {
    const b = (await tx.get(ref)).data() as Booking | undefined
    if (!b || b.uid !== uid) throw new HttpsError('not-found', 'Reserva não encontrada.')
    if (b.status !== 'paid') throw new HttpsError('failed-precondition', 'Essa reserva não pode ser trocada.')
    if (!canStillChange(settings, b.startAt.toMillis(), now)) throw new HttpsError('failed-precondition', tooLate(settings))
    if (b.courtId === input.courtId && b.date === input.date && b.hour === input.hour) throw new HttpsError('failed-precondition', 'Esse já é o seu horário.')
    const { customer, target, key } = await readTarget(tx, uid, settings, input, now, bookingId)

    const to: Target = { ...target, price: b.courtId === target.courtId ? b.price : target.price }
    const diff = to.price - b.price
    if (diff <= 0) {
      moveCredit(tx, uid, -diff, 'change', bookingId)
      moveBooking(tx, ref, b, to, takeFromFunds(b.funds, -diff))
      return null
    }
    const { fromCredit, fromPix } = splitPrice(diff, customer.credit)
    moveCredit(tx, uid, -fromCredit, 'used', bookingId)
    if (!fromPix) {
      moveBooking(tx, ref, b, to, { ...b.funds, credit: b.funds.credit + fromCredit })
      return null
    }
    const expiresAt = now + settings.holdMin * 60000
    tx.update(ref, { change: { ...to, creditUsed: fromCredit, paymentId: paymentRef.id } })
    tx.create(paymentRef, newPayment(uid, bookingId, 'change', fromPix, paymentProvider().name, expiresAt))
    putSlot(tx, to.date, key, 'h', bookingId, expiresAt)
    return { amount: fromPix, description: `Troca para ${describe(to)}`, expiresAt }
  })
  if (!charge) return { bookingId, paymentId: null }
  await issuePix(paymentRef.id, charge)
  return { bookingId, paymentId: paymentRef.id }
}

/** Passa a reserva para o novo horário: solta o antigo e ocupa o novo. */
function moveBooking(tx: Transaction, ref: DocumentReference, b: Booking, to: Target, funds: Funds) {
  putSlot(tx, b.date, slotKey(b.courtId, b.hour), null)
  putSlot(tx, to.date, slotKey(to.courtId, to.hour), 'b', ref.id)
  tx.update(ref, {
    courtId: to.courtId,
    courtName: to.courtName,
    date: to.date,
    hour: to.hour,
    price: to.price,
    startAt: Timestamp.fromMillis(slotStart(to.date, to.hour)),
    funds,
    change: null,
    history: FieldValue.arrayUnion({ courtName: b.courtName, date: b.date, hour: b.hour, at: Timestamp.now() }),
    updatedAt: stamp(),
  })
}

// ---------- Pagamento ----------

/** Confere no provedor e aplica: pago confirma a reserva; vencido solta o horário. Pode ser chamado quantas vezes for. */
export async function checkPayment(paymentId: string, now = Date.now()) {
  const p = (await payments().doc(paymentId).get()).data() as Payment | undefined
  if (!p) throw new HttpsError('not-found', 'Pagamento não encontrado.')
  if (p.status === 'paid' || p.status === 'refunded') return
  const provider = providerByName(p.provider)
  const remote = p.providerId ? await provider.getStatus(p.providerId) : { status: 'cancelled' as const, paidAmount: 0 }
  if (remote.status === 'paid') return applyPaid(paymentId, remote.paidAmount, now)
  if (p.status !== 'pending' || now < p.expiresAt.toMillis()) return
  if (p.providerId && remote.status === 'pending') {
    try {
      await provider.cancel(p.providerId)
    } catch (err) {
      // Pode ter sido paga neste instante: só solta o horário depois de ter certeza.
      const again = await provider.getStatus(p.providerId)
      if (again.status === 'paid') return applyPaid(paymentId, again.paidAmount, now)
      if (again.status === 'pending') throw err
    }
  }
  await release(paymentId, 'expired')
}

/**
 * Aplica um pagamento confirmado pelo provedor, uma vez só. Pagamento que chegou tarde entra se o horário
 * ainda estiver livre; senão é devolvido. Valor diferente do cobrado também é devolvido.
 */
async function applyPaid(paymentId: string, paidAmount: number, now: number) {
  const ref = payments().doc(paymentId)
  const settings = await loadSettings()
  const refund = await db.runTransaction(async (tx) => {
    const p = (await tx.get(ref)).data() as Payment
    if (p.status === 'paid' || p.status === 'refunded') return null
    const bRef = bookings().doc(p.bookingId)
    const b = (await tx.get(bRef)).data() as Booking
    const waiting = p.status === 'pending'
    const target = p.kind === 'booking' ? b : b.change?.paymentId === paymentId ? b.change : null
    const slots = target ? await readDay(tx, target.date) : {}
    const key = target ? slotKey(target.courtId, target.hour) : ''
    const held = waiting && slots[key]?.id === p.bookingId && slots[key]?.s === 'h'
    const others = target ? await activeOnDay(tx, p.uid, target.date, p.bookingId) : 0

    const done = { status: 'paid', paidAt: stamp(), paidAmount, openUntil: FieldValue.delete() }
    if (target && paidAmount === p.amount) {
      if (p.kind === 'booking') {
        const onTime = b.status === 'pending' && held
        // Chegou depois de vencer: só vale se o horário segue livre e não usou crédito (que já voltou para a pessoa).
        const late =
          b.status === 'expired' && b.funds.credit === 0 && isFree(slots[key], now) && slotStart(b.date, b.hour) > now && others < settings.maxPerDay
        if (onTime || late) {
          tx.update(ref, done)
          tx.update(bRef, { status: 'paid', paidAt: stamp(), 'funds.pix': [{ paymentId, amount: paidAmount }] })
          putSlot(tx, b.date, key, 'b', p.bookingId)
          return null
        }
      } else if (b.status === 'paid' && b.change && held) {
        tx.update(ref, done)
        moveBooking(tx, bRef, b, b.change, { credit: b.funds.credit + b.change.creditUsed, pix: [...b.funds.pix, { paymentId, amount: paidAmount }] })
        return null
      }
    }
    // Não dá para usar: devolve tudo e desfaz o que ainda estiver guardado.
    if (waiting) releaseIn(tx, p, bRef, b, slots, 'expired')
    tx.update(ref, { ...done, status: 'refunded' })
    logger.warn('court_payment_refunded', { paymentId, kind: p.kind, waiting, amountOk: paidAmount === p.amount })
    return queueRefund(tx, { paymentId, amount: paidAmount, uid: p.uid, bookingId: p.bookingId, customerName: b.customerName, reason: 'late' })
  })
  if (refund) await processRefund(refund.id)
}

/** Solta o horário guardado e devolve o crédito usado (dentro de uma transação que já leu tudo). */
function releaseIn(tx: Transaction, p: Payment, bRef: DocumentReference, b: Booking, slots: Slots, status: 'expired' | 'cancelled') {
  const free = (t: SlotRef) => {
    const key = slotKey(t.courtId, t.hour)
    if (slots[key]?.id === bRef.id && slots[key]?.s === 'h') putSlot(tx, t.date, key, null)
  }
  if (p.kind === 'booking') {
    if (b.status !== 'pending') return
    free(b)
    moveCredit(tx, p.uid, b.funds.credit, 'returned', bRef.id)
    tx.update(bRef, { status, updatedAt: stamp() })
  } else if (b.change) {
    free(b.change)
    moveCredit(tx, p.uid, b.change.creditUsed, 'returned', bRef.id)
    tx.update(bRef, { change: null, updatedAt: stamp() })
  }
}

async function release(paymentId: string, status: 'expired' | 'cancelled') {
  const ref = payments().doc(paymentId)
  await db.runTransaction(async (tx) => {
    const p = (await tx.get(ref)).data() as Payment | undefined
    if (!p || p.status !== 'pending') return
    const bRef = bookings().doc(p.bookingId)
    const b = (await tx.get(bRef)).data() as Booking
    const target = p.kind === 'booking' ? b : b.change
    const slots = target ? await readDay(tx, target.date) : {}
    releaseIn(tx, p, bRef, b, slots, status)
    tx.update(ref, { status, openUntil: FieldValue.delete() })
  })
}

/** A pessoa desiste do pagamento em aberto (da reserva nova ou da troca). Se já tiver pago, vale o pagamento. */
export async function abandon(uid: string, paymentId: string, now = Date.now()) {
  const p = (await payments().doc(paymentId).get()).data() as Payment | undefined
  if (!p || p.uid !== uid) throw new HttpsError('not-found', 'Pagamento não encontrado.')
  if (p.status !== 'pending') return
  if (p.providerId) {
    const provider = providerByName(p.provider)
    const appliedIfPaid = async () => {
      const remote = await provider.getStatus(p.providerId!)
      if (remote.status !== 'paid') return false
      await applyPaid(paymentId, remote.paidAmount, now)
      return true
    }
    if (await appliedIfPaid()) return
    try {
      await provider.cancel(p.providerId)
    } catch {
      if (await appliedIfPaid()) return
      throw new HttpsError('unavailable', 'Não foi possível desistir agora. Tente de novo em instantes.')
    }
  }
  await release(paymentId, 'cancelled')
}

/** Resolve os pagamentos vencidos da pessoa antes de uma nova ação. */
async function settleExpired(uid: string, now: number) {
  const snap = await payments().where('uid', '==', uid).where('status', '==', 'pending').get()
  for (const d of snap.docs) if ((d.get('expiresAt') as Timestamp).toMillis() <= now) await checkPayment(d.id, now)
}

// ---------- Cancelar ----------

/** Cancela uma reserva paga. A pessoa escolhe: Pix de volta ou crédito. A equipe pode cancelar fora do prazo (chuva, manutenção). */
export async function cancel(bookingId: string, method: 'pix' | 'credit', who: { uid: string; staff: boolean }, now = Date.now()) {
  const settings = await loadSettings()
  const ref = bookings().doc(bookingId)
  const first = (await ref.get()).data() as Booking | undefined
  if (!first || (!who.staff && first.uid !== who.uid)) throw new HttpsError('not-found', 'Reserva não encontrada.')
  // Pagamento em aberto (da própria reserva ou de uma troca): resolve antes.
  const open = first.status === 'pending' ? first.paymentId : first.change?.paymentId
  if (open) await abandon(first.uid, open, now)
  if (first.status === 'pending' && (await ref.get()).get('status') !== 'paid') return { pix: 0, credit: 0 }

  const out = await db.runTransaction(async (tx) => {
    const b = (await tx.get(ref)).data() as Booking
    if (b.status !== 'paid') throw new HttpsError('failed-precondition', 'Essa reserva já foi cancelada.')
    if (b.change) throw new HttpsError('aborted', 'Há uma troca em andamento. Tente de novo em instantes.')
    if (!who.staff && !canStillChange(settings, b.startAt.toMillis(), now)) throw new HttpsError('failed-precondition', tooLate(settings))
    const slots = await readDay(tx, b.date)
    const key = slotKey(b.courtId, b.hour)
    const plan = refundPlan(b.funds, method)
    const pix = plan.pix.reduce((a, p) => a + p.amount, 0)
    if (slots[key]?.id === bookingId) putSlot(tx, b.date, key, null)
    moveCredit(tx, b.uid, plan.credit, 'cancelled', bookingId)
    const refunds = plan.pix.map((p) => queueRefund(tx, { ...p, uid: b.uid, bookingId, customerName: b.customerName, reason: 'cancelled' }))
    tx.update(ref, {
      status: 'cancelled',
      cancelledAt: stamp(),
      cancelledBy: who.staff ? 'staff' : 'customer',
      refund: { pix, credit: plan.credit, pixDone: pix === 0 },
    })
    return { refunds, pix, credit: plan.credit }
  })
  for (const r of out.refunds) await processRefund(r.id)
  return { pix: out.pix, credit: out.credit }
}

/** Executa uma devolução por Pix. Repetir é seguro: a chave de idempotência é o código da devolução. */
export async function processRefund(refundId: string) {
  const ref = db.collection('refunds').doc(refundId)
  const r = (await ref.get()).data() as { paymentId: string; amount: number; bookingId: string; status: string; tries: number } | undefined
  if (!r || r.status === 'done') return
  try {
    const p = (await payments().doc(r.paymentId).get()).data() as Payment
    await providerByName(p.provider).refund(p.providerId!, r.amount, refundId)
  } catch (err) {
    const tries = r.tries + 1
    logger.error('refund_failed', { refundId, tries, err: String(err) })
    const giveUp = tries >= MAX_REFUND_TRIES
    await ref.update({
      tries,
      status: giveUp ? 'failed' : 'pending',
      retryAt: giveUp ? FieldValue.delete() : Timestamp.fromMillis(Date.now() + Math.min(60, 2 ** tries) * 60000),
    })
    return
  }
  await ref.update({ status: 'done', doneAt: stamp(), retryAt: FieldValue.delete() })
  const all = await db.collection('refunds').where('bookingId', '==', r.bookingId).get()
  if (all.docs.every((d) => d.get('status') === 'done')) {
    const b = await bookings().doc(r.bookingId).get()
    if (b.get('refund')) await b.ref.update({ 'refund.pixDone': true })
  }
}

// ---------- Rotina de cada minuto ----------

/** Pagamentos vencidos (confere no provedor antes de soltar o horário) e devoluções que faltam. */
export async function courtsTick(now = Date.now()) {
  const at = Timestamp.fromMillis(now)
  const [open, refunds] = await Promise.all([
    payments().where('openUntil', '<=', at).limit(50).get(),
    db.collection('refunds').where('retryAt', '<=', at).limit(20).get(),
  ])
  for (const d of open.docs) await checkPayment(d.id, now).catch((err) => logger.error('court_payment_check_failed', { id: d.id, err: String(err) }))
  for (const d of refunds.docs) await processRefund(d.id)
}

// ---------- Simulação ----------

/** "Simular pagamento": só enquanto o pagamento é simulado e só para quem testa. */
export async function simulate(uid: string, paymentId: string, now = Date.now()) {
  const p = (await payments().doc(paymentId).get()).data() as Payment | undefined
  if (!p || p.uid !== uid || p.provider !== 'simulated' || !p.providerId) throw new HttpsError('not-found', 'Pagamento não encontrado.')
  const customer = (await customerRef(uid).get()).data() as Customer
  if (!inEmulator() && !customer.tester) throw new HttpsError('permission-denied', 'Acesso restrito.')
  await simulatePaid(p.providerId)
  await checkPayment(paymentId, now)
}

// ---------- Painel ----------

/** Bloqueia horários livres (manutenção, evento, aula). Os já reservados ficam como estão. */
export async function block(by: string, date: string, list: { courtId: string; hour: number }[], note: string, now = Date.now()) {
  const settings = await loadSettings()
  if (!isRealDate(date) || date < dateOf(now) || date > addDays(dateOf(now), 365)) throw new HttpsError('failed-precondition', 'Escolha uma data de hoje em diante.')
  return db.runTransaction(async (tx) => {
    const slots = await readDay(tx, date)
    let blocked = 0
    let skipped = 0
    for (const { courtId, hour } of list) {
      const key = slotKey(courtId, hour)
      if (hour < settings.firstHour || hour > settings.lastHour || !isFree(slots[key], now)) {
        if (slots[key]?.s !== 'x') skipped++
        continue
      }
      putSlot(tx, date, key, 'x')
      tx.set(blockRef(date, key), { date, courtId, hour, note, by, at: stamp() })
      blocked++
    }
    return { blocked, skipped }
  })
}

export async function unblock(date: string, list: { courtId: string; hour: number }[]) {
  await db.runTransaction(async (tx) => {
    const slots = await readDay(tx, date)
    for (const { courtId, hour } of list) {
      const key = slotKey(courtId, hour)
      if (slots[key]?.s !== 'x') continue
      putSlot(tx, date, key, null)
      tx.delete(blockRef(date, key))
    }
  })
}
