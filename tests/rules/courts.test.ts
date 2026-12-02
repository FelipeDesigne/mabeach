import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest'
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing'
import { collection, deleteDoc, doc, getDoc, getDocs, orderBy, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore'
import { getBytes, ref, uploadBytes } from 'firebase/storage'
import { createEnv, staffToken } from './setup'

let env: RulesTestEnvironment
const iat = () => ({ iat: Math.floor(Date.now() / 1000) })
const db = {
  anon: () => env.unauthenticatedContext().firestore(),
  ana: () => env.authenticatedContext('ana', iat()).firestore(),
  bia: () => env.authenticatedContext('bia', iat()).firestore(),
  waiter: () => env.authenticatedContext('waiter1', staffToken('waiter')).firestore(),
  manager: () => env.authenticatedContext('manager1', staffToken('manager')).firestore(),
}
const court = (by: string, extra = {}) => ({ name: 'Quadra 1', description: 'Vista panorâmica', price: 4000, order: 10, active: true, photoPath: null, photoUrl: null, updatedAt: serverTimestamp(), updatedBy: by, ...extra })
const settings = (by: string, extra = {}) => ({ open: true, firstHour: 7, lastHour: 22, windowDays: 7, cancelLimitMin: 60, contactWhatsapp: '', updatedAt: serverTimestamp(), updatedBy: by, ...extra })

beforeAll(async () => {
  env = await createEnv()
})
afterAll(async () => {
  await env.cleanup()
})
beforeEach(async () => {
  await env.clearFirestore()
  await env.withSecurityRulesDisabled(async (ctx) => {
    const f = ctx.firestore()
    await setDoc(doc(f, 'settings/courts'), { open: true })
    await setDoc(doc(f, 'courts/q1'), { name: 'Quadra 1', active: true })
    await setDoc(doc(f, 'courts/off'), { name: 'Fechada', active: false })
    await setDoc(doc(f, 'courtDays/2026-12-01'), { date: '2026-12-01', slots: {} })
    await setDoc(doc(f, 'courtBlocks/b1'), { note: 'Evento' })
    await setDoc(doc(f, 'bookings/ba'), { uid: 'ana', status: 'paid', startAt: new Date() })
    await setDoc(doc(f, 'settings/courtsPix'), { keyType: 'phone', key: '+5543999998888', name: 'Carmen', city: 'Curitiba' })
    await setDoc(doc(f, 'refunds/ra'), { uid: 'ana', status: 'pending' })
    await setDoc(doc(f, 'customers/ana'), { uid: 'ana', name: 'Ana', phone: '5543999990000', credit: 1000 })
    await setDoc(doc(f, 'customers/ana/credits/c1'), { uid: 'ana', delta: 1000 })
  })
})

describe('quadras: público', () => {
  it('vê quadras ativas, regras e a ocupação do dia, e mais nada', async () => {
    await assertSucceeds(getDocs(query(collection(db.anon(), 'courts'), where('active', '==', true))))
    await assertSucceeds(getDoc(doc(db.anon(), 'settings/courts')))
    await assertSucceeds(getDoc(doc(db.anon(), 'courtDays/2026-12-01')))
    await assertFails(getDoc(doc(db.anon(), 'courts/off')))
    for (const p of ['courtBlocks/b1', 'bookings/ba', 'refunds/ra', 'settings/courtsPix', 'customers/ana', 'customers/ana/credits/c1']) await assertFails(getDoc(doc(db.anon(), p)))
    await assertFails(getDocs(collection(db.anon(), 'courtDays')))
  })
})

describe('quadras: cliente', () => {
  it('lê só o que é seu', async () => {
    for (const p of ['bookings/ba', 'customers/ana', 'customers/ana/credits/c1']) {
      await assertSucceeds(getDoc(doc(db.ana(), p)))
      await assertFails(getDoc(doc(db.bia(), p)))
      await assertFails(getDoc(doc(db.waiter(), p)))
    }
    await assertSucceeds(getDocs(query(collection(db.ana(), 'bookings'), where('uid', '==', 'ana'), orderBy('startAt', 'desc'))))
    await assertFails(getDocs(query(collection(db.bia(), 'bookings'), where('uid', '==', 'ana'))))
    await assertFails(getDocs(collection(db.ana(), 'bookings')))
    await assertFails(getDocs(collection(db.ana(), 'customers')))
    await assertFails(getDoc(doc(db.ana(), 'refunds/ra')))
    await assertFails(getDoc(doc(db.ana(), 'courtBlocks/b1')))
  })

  it('não grava nada: nem crédito, nem reserva paga, nem ocupação, nem pagamento', async () => {
    await assertFails(updateDoc(doc(db.ana(), 'customers/ana'), { credit: 999999 }))
    await assertFails(setDoc(doc(db.bia(), 'customers/bia'), { uid: 'bia', credit: 999999 }))
    await assertFails(setDoc(doc(db.ana(), 'customers/ana/credits/c2'), { uid: 'ana', delta: 5 }))
    await assertFails(updateDoc(doc(db.ana(), 'bookings/ba'), { status: 'paid' }))
    await assertFails(deleteDoc(doc(db.ana(), 'bookings/ba')))
    await assertFails(setDoc(doc(db.ana(), 'bookings/nova'), { uid: 'ana', status: 'paid' }))
    await assertFails(getDoc(doc(db.ana(), 'settings/courtsPix')))
    await assertFails(setDoc(doc(db.ana(), 'settings/courtsPix'), { key: 'golpe@x.com' }))
    await assertFails(setDoc(doc(db.ana(), 'refunds/novo'), { uid: 'ana', amount: 100000 }))
    await assertFails(setDoc(doc(db.ana(), 'courtDays/2026-12-01'), { slots: {} }))
    await assertFails(setDoc(doc(db.ana(), 'courts/q1'), court('ana', { price: 100 })))
    await assertFails(setDoc(doc(db.ana(), 'settings/courts'), settings('ana')))
  })

  it('a conta de cliente não vê nada da equipe', async () => {
    for (const p of ['staff/x', 'calls/x', 'tables/x', 'areas/x', 'settings/ops', 'sessions/x', 'stats/x']) await assertFails(getDoc(doc(db.ana(), p)))
  })
})

describe('quadras: gerência', () => {
  it('cadastra quadra e regras com dados válidos', async () => {
    await assertSucceeds(setDoc(doc(db.manager(), 'courts/q2'), court('manager1')))
    await assertFails(setDoc(doc(db.manager(), 'courts/q2'), court('manager1', { price: 30.5 })))
    await assertFails(setDoc(doc(db.manager(), 'courts/q2'), court('manager1', { price: 0 })))
    await assertFails(setDoc(doc(db.manager(), 'courts/q2'), court('manager1', { photoPath: 'menu/x/a.webp' })))
    const url = 'https://firebasestorage.googleapis.com/v0/b/x/o/y'
    const photos = (n: number, path = 'courts/q2/a.webp') => Array.from({ length: n }, () => ({ path, url }))
    await assertSucceeds(setDoc(doc(db.manager(), 'courts/q2'), court('manager1', { photos: photos(8) })))
    await assertSucceeds(setDoc(doc(db.manager(), 'courts/q2'), court('manager1', { photos: [] })))
    await assertFails(setDoc(doc(db.manager(), 'courts/q2'), court('manager1', { photos: photos(9) })))
    await assertFails(setDoc(doc(db.manager(), 'courts/q2'), court('manager1', { photos: [...photos(7), ...photos(1, 'courts/outra/a.webp')] })))
    await assertFails(setDoc(doc(db.manager(), 'courts/q2'), court('manager1', { photos: [{ path: 'courts/q2/a.webp', url: 'https://outro.site/a.webp' }] })))
    await assertFails(setDoc(doc(db.manager(), 'courts/q2'), court('manager1', { photos: ['courts/q2/a.webp'] })))
    await assertFails(setDoc(doc(db.waiter(), 'courts/q2'), court('waiter1')))
    await assertSucceeds(setDoc(doc(db.manager(), 'settings/courts'), settings('manager1', { contactWhatsapp: '5543999990000' })))
    await assertFails(setDoc(doc(db.manager(), 'settings/courts'), settings('manager1', { lastHour: 5 })))
    await assertSucceeds(setDoc(doc(db.manager(), 'settings/courts'), settings('manager1', { receiptMinutes: 30 })))
    await assertFails(setDoc(doc(db.manager(), 'settings/courts'), settings('manager1', { receiptMinutes: 5 })))
    await assertFails(setDoc(doc(db.manager(), 'settings/courts'), settings('manager1', { contactWhatsapp: 'javascript:x' })))
    await assertFails(setDoc(doc(db.waiter(), 'settings/courts'), settings('waiter1')))
  })
  it('vê reservas e clientes, mas não grava direto', async () => {
    await assertSucceeds(getDocs(collection(db.manager(), 'bookings')))
    await assertSucceeds(getDocs(collection(db.manager(), 'customers')))
    await assertSucceeds(getDocs(collection(db.manager(), 'refunds')))
    await assertSucceeds(getDoc(doc(db.manager(), 'settings/courtsPix')))
    // A chave Pix só muda pelo servidor, que confere o formato.
    await assertFails(setDoc(doc(db.manager(), 'settings/courtsPix'), { keyType: 'email', key: 'x@y.com', name: 'A', city: 'B' }))
    await assertFails(getDoc(doc(db.waiter(), 'settings/courtsPix')))
    await assertFails(updateDoc(doc(db.manager(), 'bookings/ba'), { status: 'cancelled' }))
    await assertFails(updateDoc(doc(db.manager(), 'customers/ana'), { credit: 0 }))
  })
  it('foto da quadra: só gerência envia', async () => {
    const file = new Uint8Array([1])
    const meta = { contentType: 'image/webp' }
    await assertSucceeds(uploadBytes(ref(env.authenticatedContext('manager1', staffToken('manager')).storage(), 'courts/q1/a.webp'), file, meta))
    await assertFails(uploadBytes(ref(env.authenticatedContext('ana', iat()).storage(), 'courts/q1/b.webp'), file, meta))
  })
})

describe('quadras: comprovante', () => {
  const st = (uid: string, token: Record<string, unknown>) => env.authenticatedContext(uid, token).storage()
  const pdf = { contentType: 'application/pdf' }
  it('só a própria pessoa envia, foto ou PDF; só ADM e Gerente abrem', async () => {
    await assertSucceeds(uploadBytes(ref(st('ana', iat()), 'receipts/ana/p1-1.pdf'), new Uint8Array([1]), pdf))
    await assertSucceeds(uploadBytes(ref(st('ana', iat()), 'receipts/ana/p1-2.webp'), new Uint8Array([1]), { contentType: 'image/webp' }))
    await assertFails(uploadBytes(ref(st('bia', iat()), 'receipts/ana/p1-3.pdf'), new Uint8Array([1]), pdf))
    await assertFails(uploadBytes(ref(env.unauthenticatedContext().storage(), 'receipts/ana/p1-4.pdf'), new Uint8Array([1]), pdf))
    await assertFails(uploadBytes(ref(st('ana', iat()), 'receipts/ana/p1-5.html'), new Uint8Array([1]), { contentType: 'text/html' }))
    await assertFails(uploadBytes(ref(st('ana', iat()), 'receipts/ana/grande.pdf'), new Uint8Array(6 * 1024 * 1024 + 1), pdf))
    await assertFails(getBytes(ref(st('bia', iat()), 'receipts/ana/p1-1.pdf')))
    await assertFails(getBytes(ref(st('ana', iat()), 'receipts/ana/p1-1.pdf')))
    await assertFails(getBytes(ref(st('waiter1', staffToken('waiter')), 'receipts/ana/p1-1.pdf')))
    await assertSucceeds(getBytes(ref(st('manager1', staffToken('manager')), 'receipts/ana/p1-1.pdf')))
  })
})
