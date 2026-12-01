import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https'
import { FieldValue } from 'firebase-admin/firestore'
import { randomInt } from 'node:crypto'
import { adminAuth, db } from '../lib/firebase'
import { audit, clientKey, parse, rateLimit, requireRole, requireUser } from '../lib/guard'
import { callableOptions } from '../lib/options'
import { courtsAdminSchema, customerSchema } from './schemas'
import { normalizePhone, weakPassword } from './rules'
import { isTestPhone } from './provider'
import { abandon, block, book, cancel, change, checkPayment, processRefund, simulate, unblock } from './service'

/** O celular vira um endereço interno, que nunca recebe mensagens (o cliente não precisa de e-mail). */
const CUSTOMER_DOMAIN = 'cliente.ma-beach.web.app'
const HOUR = 60 * 60 * 1000

async function requireCustomer(req: CallableRequest<unknown>) {
  const { uid, token } = requireUser(req)
  const snap = await db.collection('customers').doc(uid).get()
  if (!snap.exists) throw new HttpsError('permission-denied', 'Entre com a sua conta das quadras.')
  // Senha trocada pela equipe: as sessões abertas antes disso deixam de valer na hora.
  if (token.auth_time < Number(snap.get('validAfter') ?? 0)) throw new HttpsError('unauthenticated', 'Entre na sua conta de novo.')
  return uid
}

async function signUp(req: CallableRequest<unknown>, input: { name: string; phone: string; password: string }) {
  await rateLimit(clientKey(req), 'court_signup', 15, HOUR)
  const phone = normalizePhone(input.phone)
  if (!phone) throw new HttpsError('invalid-argument', 'Confira o WhatsApp: precisa ter o DDD e o 9 na frente.')
  if (weakPassword(input.password, phone)) throw new HttpsError('invalid-argument', 'Essa senha é fácil de adivinhar. Escolha outra.')
  const email = `${phone}@${CUSTOMER_DOMAIN}`
  const account = { password: input.password, displayName: input.name }
  const weak = (err: { code?: string }): never => {
    if (err.code === 'auth/invalid-password' || err.code === 'auth/password-does-not-meet-requirements') throw new HttpsError('invalid-argument', 'Escolha uma senha mais forte.')
    throw err
  }
  let uid: string
  const existing = await adminAuth.getUserByEmail(email).catch(() => null)
  if (existing) {
    const taken = existing.customClaims?.role || (await db.collection('customers').doc(existing.uid).get()).exists
    if (taken) throw new HttpsError('already-exists', 'Esse WhatsApp já tem conta. Toque em "Já tenho conta" e use a sua senha.')
    // Conta que ficou pela metade, sem cadastro: assume e troca a senha.
    await adminAuth.updateUser(existing.uid, account).catch(weak)
    await adminAuth.revokeRefreshTokens(existing.uid)
    uid = existing.uid
  } else {
    uid = (await adminAuth.createUser({ email, ...account }).catch(weak)).uid
  }
  await db
    .collection('customers')
    .doc(uid)
    .create({ uid, name: input.name, phone, credit: 0, tester: isTestPhone(phone), validAfter: Math.floor(Date.now() / 1000), createdAt: FieldValue.serverTimestamp() })
  return { ok: true }
}

/** Tudo o que o cliente faz nas quadras. Uma função só: menos espera na primeira chamada e menos custo. */
export const courts = onCall(callableOptions, async (req) => {
  const input = parse(customerSchema, req.data)
  if (input.action === 'signUp') return signUp(req, input)
  const uid = await requireCustomer(req)
  switch (input.action) {
    case 'book':
      await rateLimit(uid, 'court_book', 15, HOUR)
      return book(uid, input)
    case 'change':
      await rateLimit(uid, 'court_change', 15, HOUR)
      return change(uid, input.bookingId, input)
    case 'cancel':
      await rateLimit(uid, 'court_cancel', 20, HOUR)
      return cancel(input.bookingId, input.refund, { uid, staff: false })
    case 'abandon':
      await rateLimit(uid, 'court_cancel', 20, HOUR)
      await abandon(uid, input.paymentId)
      return { ok: true }
    case 'check': {
      await rateLimit(uid, 'court_check', 240, HOUR)
      const p = await db.collection('payments').doc(input.paymentId).get()
      if (!p.exists || p.get('uid') !== uid) throw new HttpsError('not-found', 'Pagamento não encontrado.')
      await checkPayment(input.paymentId)
      return { ok: true }
    }
    case 'simulate':
      await rateLimit(uid, 'court_simulate', 30, HOUR)
      await simulate(uid, input.paymentId)
      return { ok: true }
  }
})

/** Painel das quadras: bloquear horários, cancelar reserva, senha nova para cliente e devoluções com problema. */
export const courtsAdmin = onCall(callableOptions, async (req) => {
  const { uid: by } = await requireRole(req, ['admin', 'manager'])
  const input = parse(courtsAdminSchema, req.data)
  await rateLimit(by, 'courts_admin', 200, HOUR)
  switch (input.action) {
    case 'block': {
      const out = await block(by, input.date, input.slots, input.note)
      await audit('court_blocked', { by, date: input.date, blocked: out.blocked })
      return out
    }
    case 'unblock':
      await unblock(input.date, input.slots)
      await audit('court_unblocked', { by, date: input.date, count: input.slots.length })
      return { ok: true }
    case 'cancel': {
      const out = await cancel(input.bookingId, input.refund, { uid: by, staff: true })
      await audit('court_booking_cancelled', { by, bookingId: input.bookingId, pix: out.pix, credit: out.credit })
      return out
    }
    case 'resetPassword': {
      const ref = db.collection('customers').doc(input.uid)
      const customer = await ref.get()
      if (!customer.exists) throw new HttpsError('not-found', 'Cliente não encontrado.')
      let password = ''
      do password = String(randomInt(100000, 1000000))
      while (weakPassword(password, String(customer.get('phone'))))
      await adminAuth.updateUser(input.uid, { password })
      await adminAuth.revokeRefreshTokens(input.uid)
      await ref.update({ validAfter: Math.floor(Date.now() / 1000) })
      await audit('court_customer_password', { by, uid: input.uid })
      return { password }
    }
    case 'retryRefund': {
      const ref = db.collection('refunds').doc(input.refundId)
      if (!(await ref.get()).exists) throw new HttpsError('not-found', 'Devolução não encontrada.')
      await processRefund(input.refundId)
      await audit('court_refund_retry', { by, refundId: input.refundId })
      return { status: String((await ref.get()).get('status')) }
    }
  }
})
