import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https'
import { FieldValue } from 'firebase-admin/firestore'
import { getStorage } from 'firebase-admin/storage'
import { randomInt } from 'node:crypto'
import { adminAuth, db } from '../lib/firebase'
import { audit, clientKey, parse, rateLimit, requireRole, requireUser } from '../lib/guard'
import { callableOptions } from '../lib/options'
import { courtsAdminSchema, customerSchema } from './schemas'
import { normalizePhone, weakPassword } from './rules'
import { normalizePixKey } from './pix'
import { approve, attachReceipt, block, book, cancel, cancelChange, change, claimRefund, refuse, settleRefund, unblock } from './service'

/** O celular vira um endereço interno, que nunca recebe mensagens (o cliente não precisa de e-mail). */
const CUSTOMER_DOMAIN = 'cliente.ma-beach.web.app'
const HOUR = 60 * 60 * 1000

/** Comprovante: foto ou PDF, até 6 MB (as mesmas regras do Storage). */
const RECEIPT_TYPE = /^(image\/(jpeg|png|webp|heic|heif)|application\/pdf)$/
const RECEIPT_MAX = 6 * 1024 * 1024

/** Confere no Storage o arquivo que o cliente diz ter mandado: dele, existe, tipo e tamanho certos. */
async function checkReceipt(uid: string, path: string) {
  if (!new RegExp(`^receipts/${uid}/[A-Za-z0-9._-]{1,80}$`).test(path)) throw new HttpsError('invalid-argument', 'Confira o arquivo e tente de novo.')
  const file = getStorage().bucket().file(path)
  const [exists] = await file.exists()
  if (!exists) throw new HttpsError('not-found', 'O arquivo não chegou. Tente enviar de novo.')
  const [meta] = await file.getMetadata()
  const contentType = String(meta.contentType ?? '')
  if (!RECEIPT_TYPE.test(contentType) || Number(meta.size ?? 0) > RECEIPT_MAX) throw new HttpsError('invalid-argument', 'Envie uma foto ou um PDF de até 6 MB.')
  return contentType
}

/** Celulares (com 55 e DDD, separados por vírgula) que testam o agendamento quando ele está fechado. */
const isTestPhone = (phone: string) =>
  (process.env.COURTS_TEST_PHONES ?? '')
    .split(',')
    .map((s) => s.replace(/\D/g, ''))
    .filter(Boolean)
    .includes(phone)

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
    case 'cancelChange':
      await rateLimit(uid, 'court_cancel', 20, HOUR)
      return cancelChange(uid, input.bookingId, input.paid)
    case 'claimRefund':
      await rateLimit(uid, 'court_cancel', 20, HOUR)
      return claimRefund(uid, input.bookingId)
    case 'attachReceipt': {
      await rateLimit(uid, 'court_receipt', 20, HOUR)
      const contentType = await checkReceipt(uid, input.path)
      return attachReceipt(uid, input.bookingId, { path: input.path, name: input.name || 'comprovante', contentType })
    }
  }
})

/** Painel das quadras: aceitar e recusar pedidos, devoluções, bloqueios, cancelar reserva, senha de cliente e chave Pix. */
export const courtsAdmin = onCall(callableOptions, async (req) => {
  const { uid: by } = await requireRole(req, ['admin', 'manager'])
  const input = parse(courtsAdminSchema, req.data)
  await rateLimit(by, 'courts_admin', 300, HOUR)
  switch (input.action) {
    case 'approve': {
      const out = await approve(by, input.bookingId)
      await audit('court_approved', { by, bookingId: input.bookingId, kind: out.kind })
      return out
    }
    case 'refuse': {
      const out = await refuse(by, input.bookingId, input.reason)
      await audit('court_refused', { by, bookingId: input.bookingId, kind: out.kind })
      return out
    }
    case 'refundDone':
    case 'refundNotReceived':
      await settleRefund(by, input.refundId, input.action === 'refundDone' ? 'done' : 'dismissed')
      await audit('court_refund_settled', { by, refundId: input.refundId, outcome: input.action })
      return { ok: true }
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
    case 'savePix': {
      const key = normalizePixKey(input.keyType, input.key)
      if (!key) throw new HttpsError('invalid-argument', 'Confira a chave Pix: ela não bate com o tipo escolhido.')
      await db.doc('settings/courtsPix').set({ keyType: input.keyType, key, name: input.name, city: input.city, updatedAt: FieldValue.serverTimestamp(), updatedBy: by })
      // Só o tipo: a chave em si não vai para o registro.
      await audit('court_pix_saved', { by, keyType: input.keyType })
      return { ok: true }
    }
  }
})
