import { HttpsError } from 'firebase-functions/v2/https'
import { logger } from 'firebase-functions/v2'
import { FieldValue, Timestamp, type DocumentReference, type Transaction } from 'firebase-admin/firestore'
import { randomInt } from 'node:crypto'
import { db } from '../lib/firebase'
import { pushToRoles } from '../lib/push'
import {
  addDays,
  canStillChange,
  dateOf,
  DEFAULT_COURTS,
  hoursOf,
  isFree,
  isRealDate,
  MAX_OPEN_REQUESTS,
  refundPlan,
  slotKey,
  slotStart,
  slotProblem,
  splitPrice,
  takeFromFunds,
  type CourtsSettings,
  type Funds,
  type Slot,
  type Slots,
} from './rules'
import { brCode, type PixSettings } from './pix'

/*
 * Pagamento manual: o cliente faz o pedido e paga o Pix; os horários ficam travados até a equipe aceitar ou recusar
 * no painel (ou até o horário passar sem resposta). Só o servidor escreve:
 *   courtDays/{data}     ocupação do dia, pública e sem dados de ninguém
 *   bookings/{id}        reservas e pedidos (`waiting` = tem algo esperando a equipe)
 *   customers/{uid}      nome, celular e crédito; `customers/{uid}/credits` é o extrato
 *   refunds/{id}         devoluções por Pix que a equipe faz no banco e marca como feitas
 */
type Block = { courtId: string; courtName: string; date: string; hour: number; hours: number; price: number }
/** Comprovante do Pix que o cliente mandou pelo app (arquivo no Storage, em `receipts/{uid}/`). */
export type Receipt = { path: string; name: string; contentType: string; at: Timestamp }
/** O que falta receber: valor no Pix, crédito já descontado, código do pedido, o "copia e cola" e o comprovante. */
type Request = { amount: number; creditUsed: number; code: string; pix: string | null; at: Timestamp; receipt?: Receipt | null; receiptDue?: Timestamp | null }
type Booking = Block & {
  uid: string
  customerName: string
  customerPhone: string
  startAt: Timestamp
  status: 'pending' | 'paid' | 'cancelled' | 'refused' | 'expired'
  funds: Funds
  request: Request | null
  change: (Block & Request) | null
  pendingUntil?: Timestamp
}
type Customer = { name: string; phone: string; credit: number; tester?: boolean }
type Target = { courtId: string; date: string; hour: number }

const bookings = () => db.collection('bookings')
const dayRef = (date: string) => db.collection('courtDays').doc(date)
const blockRef = (date: string, key: string) => db.collection('courtBlocks').doc(`${date}_${key}`)
const customerRef = (uid: string) => db.collection('customers').doc(uid)
const stamp = () => FieldValue.serverTimestamp()
const HOUR_MS = 3600000
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const newCode = () => Array.from({ length: 6 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('')
const keysOf = (b: { courtId: string; hour: number; hours: number }) => hoursOf(b.hour, b.hours).map((h) => slotKey(b.courtId, h))
const endOf = (b: { date: string; hour: number; hours: number }) => slotStart(b.date, b.hour) + b.hours * HOUR_MS
/** Até quando o comprovante precisa chegar (só quando há Pix para pagar). */
const receiptDueAt = (s: CourtsSettings, pix: string | null, now: number) => (pix ? now + s.receiptMinutes * 60000 : null)
/** Quando o pedido sai sozinho: no fim do prazo do comprovante (se ainda não chegou) ou quando o horário passar. */
const untilOf = (due: number | null, last: number) => Timestamp.fromMillis(due === null ? last : Math.min(due, last))
/** "Quadra 1, 03/12, 19h às 21h" para avisos e para a descrição do Pix. */
export const describe = (b: Block) => `${b.courtName}, ${b.date.slice(8)}/${b.date.slice(5, 7)}, ${b.hour}h às ${b.hour + b.hours}h`

async function loadSettings(): Promise<CourtsSettings> {
  const snap = await db.doc('settings/courts').get()
  return { ...DEFAULT_COURTS, ...(snap.data() as Partial<CourtsSettings> | undefined) }
}
async function loadPix(): Promise<PixSettings | null> {
  const snap = await db.doc('settings/courtsPix').get()
  return snap.exists && snap.get('key') ? (snap.data() as PixSettings) : null
}
const pixFor = (pix: PixSettings | null, amount: number, code: string) =>
  pix ? brCode({ key: pix.key, name: pix.name, city: pix.city, amount, txid: `MAB${code}` }) : null

/** Agendamento fechado: só os celulares de teste passam. */
function assertOpen(s: CourtsSettings, c: Customer) {
  if (!s.open && !c.tester) throw new HttpsError('failed-precondition', 'O agendamento das quadras ainda não está aberto.')
}

/** Grava a situação final de cada horário de um dia, numa escrita só (null = livre). */
function writeSlots(tx: Transaction, date: string, changes: Record<string, Slot | null>) {
  if (!Object.keys(changes).length) return
  const slots = Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v ?? FieldValue.delete()]))
  tx.set(dayRef(date), { date, slots }, { merge: true })
}

/** Soma ou tira crédito e registra no extrato da pessoa. */
function moveCredit(tx: Transaction, uid: string, delta: number, reason: 'used' | 'returned' | 'cancelled' | 'change', bookingId: string) {
  if (!delta) return
  tx.update(customerRef(uid), { credit: FieldValue.increment(delta) })
  tx.create(customerRef(uid).collection('credits').doc(), { uid, delta, reason, bookingId, at: stamp() })
}

/** Devolução por Pix que a equipe faz no banco. `claimed`: a pessoa disse que já tinha pago um pedido que não foi aceito. */
function queueRefund(tx: Transaction, b: Booking, bookingId: string, amount: number, kind: 'cancel' | 'claimed') {
  tx.create(db.collection('refunds').doc(), {
    uid: b.uid,
    customerName: b.customerName,
    customerPhone: b.customerPhone,
    bookingId,
    amount,
    kind,
    status: 'pending',
    createdAt: stamp(),
  })
}

async function readDay(tx: Transaction, date: string) {
  return ((await tx.get(dayRef(date))).get('slots') as Slots | undefined) ?? {}
}

/** Aviso no celular da equipe (só quem tem os avisos ligados). Nunca impede o pedido. */
async function notifyStaff(title: string, body: string, tag: string) {
  await pushToRoles(['admin', 'manager'], { title, body, url: '/admin/quadras', tag, renotify: true }).catch((err) =>
    logger.warn('court_push_failed', { err: String(err) }),
  )
}

/** Confere quadra, horário e ocupação (dentro da transação). `mine`: horários que já são desta reserva (troca). */
async function readTarget(tx: Transaction, s: CourtsSettings, input: Target, hours: number, now: number, mine?: string) {
  const court = await tx.get(db.collection('courts').doc(input.courtId))
  if (!court.exists || court.get('active') !== true) throw new HttpsError('not-found', 'Essa quadra não está disponível.')
  const problem = slotProblem(s, input.date, input.hour, hours, now)
  if (problem) throw new HttpsError('failed-precondition', problem)
  const slots = await readDay(tx, input.date)
  const block: Block = { courtId: input.courtId, courtName: String(court.get('name')), date: input.date, hour: input.hour, hours, price: Number(court.get('price')) * hours }
  const taken = keysOf(block).some((k) => !isFree(slots[k]) && !(mine && slots[k]?.id === mine))
  if (taken) throw new HttpsError('already-exists', hours > 1 ? 'Algum desses horários já está ocupado. Escolha outro.' : 'Esse horário acabou de ser reservado por outra pessoa. Escolha outro.')
  return { block, slots }
}

async function assertFewOpen(tx: Transaction, uid: string) {
  const open = await tx.get(bookings().where('uid', '==', uid).where('waiting', '==', true))
  if (open.size >= MAX_OPEN_REQUESTS) {
    throw new HttpsError('failed-precondition', `Você já tem ${MAX_OPEN_REQUESTS} pedidos esperando confirmação. Aguarde o MA Beach confirmar antes de pedir outro.`)
  }
}

// ---------- Pedir ----------

/**
 * Pedido de reserva: trava os horários na hora e gera o Pix. A equipe confirma depois de ver o pagamento.
 * Se o crédito cobrir tudo, já sai confirmado. Preço e crédito são calculados aqui; do app vem só quadra, dia, hora e quantas horas.
 */
export async function book(uid: string, input: Target & { hours: number }, now = Date.now()) {
  const [settings, pix] = await Promise.all([loadSettings(), loadPix()])
  const ref = bookings().doc()
  const code = newCode()

  const out = await db.runTransaction(async (tx) => {
    const customer = (await tx.get(customerRef(uid))).data() as Customer
    assertOpen(settings, customer)
    const { block } = await readTarget(tx, settings, input, input.hours, now)
    await assertFewOpen(tx, uid)
    const { fromCredit, fromPix } = splitPrice(block.price, customer.credit)
    const base = {
      ...block,
      uid,
      customerName: customer.name,
      customerPhone: customer.phone,
      startAt: Timestamp.fromMillis(slotStart(block.date, block.hour)),
      funds: { credit: fromCredit, pix: 0 },
      change: null,
      createdAt: stamp(),
    }
    moveCredit(tx, uid, -fromCredit, 'used', ref.id)
    const confirmed = fromPix === 0
    const pixCode = confirmed ? null : pixFor(pix, fromPix, code)
    const due = receiptDueAt(settings, pixCode, now)
    tx.create(ref, {
      ...base,
      status: confirmed ? 'paid' : 'pending',
      request: confirmed
        ? null
        : { amount: fromPix, creditUsed: fromCredit, code, pix: pixCode, at: Timestamp.fromMillis(now), receiptDue: due === null ? null : Timestamp.fromMillis(due) },
      waiting: !confirmed,
      ...(confirmed ? { paidAt: stamp() } : { pendingUntil: untilOf(due, endOf(block)) }),
    })
    const s = confirmed ? 'b' : 'h'
    writeSlots(tx, block.date, Object.fromEntries(keysOf(block).map((k) => [k, { s, id: ref.id, u: null }])))
    return { confirmed, block, customer, fromPix }
  })
  if (!out.confirmed) await notifyStaff('Novo pedido de quadra', `${out.customer.name}: ${describe(out.block)}, receber ${(out.fromPix / 100).toFixed(2).replace('.', ',')}`, `court-${ref.id}`)
  return { bookingId: ref.id, status: out.confirmed ? 'paid' : 'pending' }
}

// ---------- Trocar ----------

const tooLate = (s: CourtsSettings) => `Só dá para cancelar ou trocar até ${s.cancelLimitMin === 60 ? '1 hora' : `${s.cancelLimitMin} minutos`} antes.`

/** Passa a reserva para outro bloco: solta os horários antigos e ocupa os novos (com `s`). */
function moveSlots(tx: Transaction, from: Block, to: Block, id: string, s: 'h' | 'b', fromSlots: Slots) {
  const byDate: Record<string, Record<string, Slot | null>> = {}
  for (const k of keysOf(from)) if (fromSlots[k]?.id === id) (byDate[from.date] ??= {})[k] = null
  for (const k of keysOf(to)) (byDate[to.date] ??= {})[k] = { s, id, u: null }
  for (const [date, changes] of Object.entries(byDate)) writeSlots(tx, date, changes)
}

const blockFields = (b: Block) => ({ courtId: b.courtId, courtName: b.courtName, date: b.date, hour: b.hour, hours: b.hours, price: b.price, startAt: Timestamp.fromMillis(slotStart(b.date, b.hour)) })

/**
 * Troca de quadra, dia ou hora (mesma quantidade de horas).
 * Reserva confirmada: mesmo valor ou mais barata troca na hora (a diferença vira crédito); mais cara paga a diferença e a equipe confirma.
 * Pedido ainda não confirmado: troca na hora se o valor for o mesmo.
 */
export async function change(uid: string, bookingId: string, input: Target, now = Date.now()) {
  const [settings, pix] = await Promise.all([loadSettings(), loadPix()])
  const ref = bookings().doc(bookingId)
  const code = newCode()

  const out = await db.runTransaction(async (tx) => {
    const b = (await tx.get(ref)).data() as Booking | undefined
    if (!b || b.uid !== uid) throw new HttpsError('not-found', 'Reserva não encontrada.')
    if (b.status !== 'paid' && b.status !== 'pending') throw new HttpsError('failed-precondition', 'Essa reserva não pode ser trocada.')
    if (b.change) throw new HttpsError('failed-precondition', 'Você já tem uma troca esperando confirmação.')
    if (b.status === 'paid' && !canStillChange(settings, b.startAt.toMillis(), now)) throw new HttpsError('failed-precondition', tooLate(settings))
    if (b.courtId === input.courtId && b.date === input.date && b.hour === input.hour) throw new HttpsError('failed-precondition', 'Esse já é o seu horário.')
    const customer = (await tx.get(customerRef(uid))).data() as Customer
    assertOpen(settings, customer)
    const fromSlots = await readDay(tx, b.date)
    const { block } = await readTarget(tx, settings, input, b.hours, now, bookingId)
    const to: Block = { ...block, price: block.courtId === b.courtId ? b.price : block.price }
    const diff = to.price - b.price

    if (b.status === 'pending') {
      if (diff !== 0) throw new HttpsError('failed-precondition', 'Seu pedido ainda não foi confirmado. Para trocar para uma quadra de outro valor, cancele o pedido e faça outro.')
      moveSlots(tx, b, to, bookingId, 'h', fromSlots)
      const due = b.request?.receipt ? null : (b.request?.receiptDue?.toMillis() ?? null)
      tx.update(ref, { ...blockFields(to), pendingUntil: untilOf(due, endOf(to)), history: FieldValue.arrayUnion(historyOf(b)), updatedAt: stamp() })
      return { notify: false, to }
    }
    if (diff <= 0) {
      moveCredit(tx, uid, -diff, 'change', bookingId)
      moveSlots(tx, b, to, bookingId, 'b', fromSlots)
      tx.update(ref, { ...blockFields(to), funds: takeFromFunds(b.funds, -diff), history: FieldValue.arrayUnion(historyOf(b)), updatedAt: stamp() })
      return { notify: false, to }
    }
    const { fromCredit, fromPix } = splitPrice(diff, customer.credit)
    moveCredit(tx, uid, -fromCredit, 'used', bookingId)
    if (!fromPix) {
      moveSlots(tx, b, to, bookingId, 'b', fromSlots)
      tx.update(ref, { ...blockFields(to), funds: { ...b.funds, credit: b.funds.credit + fromCredit }, history: FieldValue.arrayUnion(historyOf(b)), updatedAt: stamp() })
      return { notify: false, to }
    }
    // Mais cara: guarda o novo horário e mantém o antigo até a equipe confirmar a diferença.
    const changePix = pixFor(pix, fromPix, code)
    const changeDue = receiptDueAt(settings, changePix, now)
    writeSlots(tx, to.date, Object.fromEntries(keysOf(to).filter((k) => !(to.date === b.date && keysOf(b).includes(k))).map((k) => [k, { s: 'h', id: bookingId, u: null }])))
    tx.update(ref, {
      change: { ...to, amount: fromPix, creditUsed: fromCredit, code, pix: changePix, at: Timestamp.fromMillis(now), receiptDue: changeDue === null ? null : Timestamp.fromMillis(changeDue) },
      waiting: true,
      pendingUntil: untilOf(changeDue, slotStart(to.date, to.hour)),
      updatedAt: stamp(),
    })
    return { notify: true, to, name: customer.name, fromPix }
  })
  if (out.notify) await notifyStaff('Pedido de troca de quadra', `${out.name}: para ${describe(out.to)}, receber ${(out.fromPix! / 100).toFixed(2).replace('.', ',')}`, `court-${bookingId}`)
  return { bookingId, waiting: out.notify }
}

const historyOf = (b: Block) => ({ courtName: b.courtName, date: b.date, hour: b.hour, hours: b.hours, at: Timestamp.now() })

/** Desfaz a troca que esperava a diferença: solta os horários novos (os antigos continuam) e devolve o crédito usado. */
function dropChange(tx: Transaction, ref: DocumentReference, b: Booking, slots: Slots) {
  const c = b.change!
  const original = new Set(c.date === b.date ? keysOf(b) : [])
  writeSlots(tx, c.date, Object.fromEntries(keysOf(c).filter((k) => !original.has(k) && slots[k]?.id === ref.id).map((k) => [k, null])))
  moveCredit(tx, b.uid, c.creditUsed, 'returned', ref.id)
  tx.update(ref, { change: null, waiting: false, pendingUntil: FieldValue.delete(), updatedAt: stamp() })
}

/** Solta os horários de um pedido não confirmado e devolve o crédito usado. */
function dropRequest(tx: Transaction, ref: DocumentReference, b: Booking, slots: Slots, status: 'refused' | 'cancelled' | 'expired', extra: Record<string, unknown> = {}) {
  writeSlots(tx, b.date, Object.fromEntries(keysOf(b).filter((k) => slots[k]?.id === ref.id).map((k) => [k, null])))
  moveCredit(tx, b.uid, b.funds.credit, 'returned', ref.id)
  tx.update(ref, { status, waiting: false, pendingUntil: FieldValue.delete(), updatedAt: stamp(), ...extra })
}

// ---------- Comprovante ----------

/** Prende o comprovante ao pedido (ou à troca) que está esperando a equipe. Mandar de novo troca pelo mais recente. */
export async function attachReceipt(uid: string, bookingId: string, file: Omit<Receipt, 'at'>, now = Date.now()) {
  const ref = bookings().doc(bookingId)
  const out = await db.runTransaction(async (tx) => {
    const b = (await tx.get(ref)).data() as Booking | undefined
    if (!b || b.uid !== uid) throw new HttpsError('not-found', 'Pedido não encontrado.')
    const field = b.change ? 'change' : b.status === 'pending' && b.request ? 'request' : null
    if (!field) throw new HttpsError('failed-precondition', 'Esse pedido não está mais esperando o pagamento.')
    const req = (field === 'change' ? b.change : b.request)!
    const receipt: Receipt = { ...file, at: Timestamp.fromMillis(now) }
    tx.update(ref, {
      [`${field}.receipt`]: receipt,
      // Com o comprovante, o pedido espera a equipe (até o horário começar, na troca, ou acabar, no pedido).
      pendingUntil: Timestamp.fromMillis(field === 'change' ? slotStart(b.change!.date, b.change!.hour) : endOf(b)),
      receipts: FieldValue.arrayUnion({ ...receipt, code: req.code, amount: req.amount }),
      updatedAt: stamp(),
    })
    return { name: b.customerName, block: field === 'change' ? b.change! : b, amount: req.amount }
  })
  await notifyStaff('Comprovante recebido', `${out.name}: ${describe(out.block)}, ${(out.amount / 100).toFixed(2).replace('.', ',')}. Confira e aceite.`, `court-${bookingId}`)
  return { ok: true }
}

// ---------- Equipe: aceitar e recusar ----------

/** Equipe viu o Pix e aceita o pedido (ou a diferença da troca). */
export async function approve(by: string, bookingId: string) {
  const ref = bookings().doc(bookingId)
  return db.runTransaction(async (tx) => {
    const b = (await tx.get(ref)).data() as Booking | undefined
    if (!b) throw new HttpsError('not-found', 'Pedido não encontrado.')
    if (b.status === 'pending' && b.request) {
      const slots = await readDay(tx, b.date)
      if (keysOf(b).some((k) => slots[k] && slots[k]?.id !== bookingId)) throw new HttpsError('aborted', 'Os horários desse pedido mudaram. Abra de novo.')
      writeSlots(tx, b.date, Object.fromEntries(keysOf(b).map((k) => [k, { s: 'b', id: bookingId, u: null }])))
      tx.update(ref, {
        status: 'paid',
        funds: { credit: b.funds.credit, pix: b.funds.pix + b.request.amount },
        request: null,
        waiting: false,
        pendingUntil: FieldValue.delete(),
        paidAt: stamp(),
        approvedBy: by,
        updatedAt: stamp(),
      })
      return { kind: 'booking' as const }
    }
    if (b.status === 'paid' && b.change) {
      const c = b.change
      const fromSlots = await readDay(tx, b.date)
      if (c.date !== b.date) await readDay(tx, c.date)
      moveSlots(tx, b, c, bookingId, 'b', fromSlots)
      tx.update(ref, {
        ...blockFields(c),
        funds: { credit: b.funds.credit + c.creditUsed, pix: b.funds.pix + c.amount },
        change: null,
        waiting: false,
        pendingUntil: FieldValue.delete(),
        history: FieldValue.arrayUnion(historyOf(b)),
        approvedBy: by,
        updatedAt: stamp(),
      })
      return { kind: 'change' as const }
    }
    throw new HttpsError('failed-precondition', 'Esse pedido já foi resolvido.')
  })
}

/** Equipe recusa: o pedido sai e os horários voltam a ficar livres. Na troca, a reserva continua como estava. */
export async function refuse(by: string, bookingId: string, reason: string) {
  const ref = bookings().doc(bookingId)
  return db.runTransaction(async (tx) => {
    const b = (await tx.get(ref)).data() as Booking | undefined
    if (!b) throw new HttpsError('not-found', 'Pedido não encontrado.')
    if (b.status === 'pending') {
      dropRequest(tx, ref, b, await readDay(tx, b.date), 'refused', { refusedReason: reason, refusedBy: by })
      return { kind: 'booking' as const }
    }
    if (b.status === 'paid' && b.change) {
      dropChange(tx, ref, b, await readDay(tx, b.change.date))
      tx.update(ref, { lastChangeRefused: reason || true })
      return { kind: 'change' as const }
    }
    throw new HttpsError('failed-precondition', 'Esse pedido já foi resolvido.')
  })
}

// ---------- Cancelar ----------

/**
 * Pedido ainda não confirmado: cancela quando quiser; `pix` = a pessoa diz que já pagou (vira devolução para a equipe conferir).
 * Reserva confirmada: até o prazo, escolhe Pix de volta ou crédito. A equipe pode cancelar fora do prazo (chuva, manutenção).
 */
export async function cancel(bookingId: string, refund: 'pix' | 'credit' | 'none', who: { uid: string; staff: boolean }, now = Date.now()) {
  const settings = await loadSettings()
  const ref = bookings().doc(bookingId)
  const out = await db.runTransaction(async (tx) => {
    const b = (await tx.get(ref)).data() as Booking | undefined
    if (!b || (!who.staff && b.uid !== who.uid)) throw new HttpsError('not-found', 'Reserva não encontrada.')
    const slots = await readDay(tx, b.date)
    const cancelledBy = who.staff ? 'staff' : 'customer'
    if (b.status === 'pending') {
      const claimed = refund === 'pix' && b.request ? b.request.amount : 0
      if (claimed) queueRefund(tx, b, bookingId, claimed, 'claimed')
      dropRequest(tx, ref, b, slots, 'cancelled', { cancelledAt: stamp(), cancelledBy, refund: { pix: claimed, credit: b.funds.credit, pixDone: claimed === 0 } })
      return { pix: claimed, credit: b.funds.credit, claimed: claimed > 0, name: b.customerName }
    }
    if (b.status !== 'paid') throw new HttpsError('failed-precondition', 'Essa reserva já foi cancelada.')
    if (b.change) throw new HttpsError('failed-precondition', 'Há uma troca esperando confirmação. Desista dela antes de cancelar.')
    if (!who.staff && !canStillChange(settings, b.startAt.toMillis(), now)) throw new HttpsError('failed-precondition', tooLate(settings))
    const plan = refundPlan(b.funds, refund === 'pix' ? 'pix' : 'credit')
    writeSlots(tx, b.date, Object.fromEntries(keysOf(b).filter((k) => slots[k]?.id === bookingId).map((k) => [k, null])))
    moveCredit(tx, b.uid, plan.credit, 'cancelled', bookingId)
    if (plan.pix) queueRefund(tx, b, bookingId, plan.pix, 'cancel')
    tx.update(ref, { status: 'cancelled', cancelledAt: stamp(), cancelledBy, refund: { pix: plan.pix, credit: plan.credit, pixDone: plan.pix === 0 }, updatedAt: stamp() })
    return { pix: plan.pix, credit: plan.credit, claimed: false, name: b.customerName }
  })
  if (out.pix && !who.staff) await notifyStaff('Devolução por Pix', `${out.name} cancelou e espera ${(out.pix / 100).toFixed(2).replace('.', ',')} de volta.`, `court-refund-${bookingId}`)
  return { pix: out.pix, credit: out.credit }
}

/** A pessoa desiste da troca que esperava a diferença. `paid` = diz que já tinha pago a diferença. */
export async function cancelChange(uid: string, bookingId: string, paid: boolean) {
  const ref = bookings().doc(bookingId)
  const out = await db.runTransaction(async (tx) => {
    const b = (await tx.get(ref)).data() as Booking | undefined
    if (!b || b.uid !== uid) throw new HttpsError('not-found', 'Reserva não encontrada.')
    if (!b.change) return { amount: 0, name: b.customerName }
    const slots = await readDay(tx, b.change.date)
    const amount = paid ? b.change.amount : 0
    if (amount) queueRefund(tx, b, bookingId, amount, 'claimed')
    dropChange(tx, ref, b, slots)
    return { amount, name: b.customerName }
  })
  if (out.amount) await notifyStaff('Devolução por Pix', `${out.name} desistiu da troca e diz que já tinha pago.`, `court-refund-${bookingId}`)
  return { ok: true }
}

/** Pedido cancelado por falta de comprovante, mas a pessoa diz que tinha pago: vira devolução para a equipe conferir. */
export async function claimRefund(uid: string, bookingId: string) {
  const ref = bookings().doc(bookingId)
  const out = await db.runTransaction(async (tx) => {
    const b = (await tx.get(ref)).data() as (Booking & { expiredReason?: string; refund?: unknown }) | undefined
    if (!b || b.uid !== uid) throw new HttpsError('not-found', 'Pedido não encontrado.')
    if (b.status !== 'expired' || b.expiredReason !== 'no_receipt' || !b.request) throw new HttpsError('failed-precondition', 'Fale com o MA Beach sobre este pedido.')
    if (b.refund) return null
    queueRefund(tx, b, bookingId, b.request.amount, 'claimed')
    tx.update(ref, { refund: { pix: b.request.amount, credit: b.funds.credit, pixDone: false }, updatedAt: stamp() })
    return { name: b.customerName, amount: b.request.amount }
  })
  if (out) await notifyStaff('Devolução por Pix', `${out.name} diz que pagou um pedido cancelado por falta de comprovante. Confira no banco.`, `court-refund-${bookingId}`)
  return { ok: true }
}

/** Equipe marca a devolução como feita no banco (ou, se a pessoa disse que pagou e o Pix não chegou, como não recebida). */
export async function settleRefund(by: string, refundId: string, outcome: 'done' | 'dismissed') {
  const ref = db.collection('refunds').doc(refundId)
  await db.runTransaction(async (tx) => {
    const r = await tx.get(ref)
    if (!r.exists) throw new HttpsError('not-found', 'Devolução não encontrada.')
    if (r.get('status') !== 'pending') return
    const others = await tx.get(db.collection('refunds').where('bookingId', '==', r.get('bookingId')).where('status', '==', 'pending'))
    const booking = await tx.get(bookings().doc(String(r.get('bookingId'))))
    tx.update(ref, { status: outcome, settledBy: by, settledAt: stamp() })
    if (booking.get('refund') && others.docs.every((d) => d.id === refundId)) {
      tx.update(booking.ref, outcome === 'done' ? { 'refund.pixDone': true } : { 'refund.pixDone': true, 'refund.notReceived': true })
    }
  })
}

// ---------- Rotina de cada minuto ----------

/** Pedido que ninguém respondeu até o horário acabar: sai da lista. Troca sem resposta até o novo horário começar: fica como estava. */
export async function courtsTick(now = Date.now()) {
  const due = await bookings().where('pendingUntil', '<=', Timestamp.fromMillis(now)).limit(50).get()
  for (const d of due.docs) {
    await db
      .runTransaction(async (tx) => {
        const b = (await tx.get(d.ref)).data() as Booking
        if (!b.pendingUntil || b.pendingUntil.toMillis() > now) return
        const late = (r: Request | null | undefined) => !!r && !r.receipt && !!r.receiptDue && r.receiptDue.toMillis() <= now
        if (b.status === 'pending') dropRequest(tx, d.ref, b, await readDay(tx, b.date), 'expired', late(b.request) ? { expiredReason: 'no_receipt' } : {})
        else if (b.change) {
          const noReceipt = late(b.change)
          dropChange(tx, d.ref, b, await readDay(tx, b.change.date))
          if (noReceipt) tx.update(d.ref, { lastChangeRefused: 'O prazo para enviar o comprovante acabou' })
        }
        else tx.update(d.ref, { waiting: false, pendingUntil: FieldValue.delete() })
      })
      .catch((err) => logger.error('court_expire_failed', { id: d.id, err: String(err) }))
  }
}

// ---------- Painel: bloqueios ----------

/** Bloqueia horários livres (manutenção, evento, aula). Os já ocupados ficam como estão. */
export async function block(by: string, date: string, list: { courtId: string; hour: number }[], note: string, now = Date.now()) {
  const settings = await loadSettings()
  if (!isRealDate(date) || date < dateOf(now) || date > addDays(dateOf(now), 365)) throw new HttpsError('failed-precondition', 'Escolha uma data de hoje em diante.')
  return db.runTransaction(async (tx) => {
    const slots = await readDay(tx, date)
    const changes: Record<string, Slot | null> = {}
    let blocked = 0
    let skipped = 0
    for (const { courtId, hour } of list) {
      const key = slotKey(courtId, hour)
      if (hour < settings.firstHour || hour > settings.lastHour || !isFree(slots[key])) {
        if (slots[key]?.s !== 'x') skipped++
        continue
      }
      changes[key] = { s: 'x', id: null, u: null }
      tx.set(blockRef(date, key), { date, courtId, hour, note, by, at: stamp() })
      blocked++
    }
    writeSlots(tx, date, changes)
    return { blocked, skipped }
  })
}

export async function unblock(date: string, list: { courtId: string; hour: number }[]) {
  await db.runTransaction(async (tx) => {
    const slots = await readDay(tx, date)
    const changes: Record<string, Slot | null> = {}
    for (const { courtId, hour } of list) {
      const key = slotKey(courtId, hour)
      if (slots[key]?.s !== 'x') continue
      changes[key] = null
      tx.delete(blockRef(date, key))
    }
    writeSlots(tx, date, changes)
  })
}
