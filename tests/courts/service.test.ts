import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../../functions/src/lib/firebase'
import { abandon, block, book, cancel, change, checkPayment, courtsTick, processRefund, simulate, unblock } from '../../functions/src/courts/service'

/** Terça, 1/12/2026, 10h em Brasília. O relógio é passado para as funções. */
const NOW = Date.parse('2026-12-01T10:00:00-03:00')
const MIN = 60000
const D1 = '2026-12-01'
const D2 = '2026-12-02'
const slot = (courtId: string, date = D1, hour = 19) => ({ courtId, date, hour })

const get = async (path: string) => (await db.doc(path).get()).data() as Record<string, any>
const booking = (id: string) => get(`bookings/${id}`)
const credit = async (uid: string) => (await get(`customers/${uid}`)).credit as number
const slotOf = async (courtId: string, date = D1, hour = 19) => (await get(`courtDays/${date}`))?.slots?.[`${courtId}_${hour}`]
const charge = (paymentId: string) => get(`simCharges/sim${paymentId}`)
const refundedOf = async (paymentId: string) => Object.values(((await charge(paymentId)).refunds ?? {}) as Record<string, number>).reduce((a, b) => a + b, 0)
const payRemote = (paymentId: string, paidAmount?: number) => db.doc(`simCharges/sim${paymentId}`).update({ status: 'paid', ...(paidAmount ? { paidAmount } : {}) })

async function person(uid: string, creditCents = 0) {
  await db.doc(`customers/${uid}`).set({ uid, name: `Pessoa ${uid}`, phone: '5543999990000', credit: creditCents })
}
async function booked(uid: string, s = slot('q3'), now = NOW) {
  const r = await book(uid, s, now)
  await simulate(uid, r.paymentId!, now)
  return r as { bookingId: string; paymentId: string }
}
/** Todo centavo tem lugar: o que a pessoa pagou = valor das reservas ativas + crédito + devolvido. */
async function balance(uid: string) {
  const pays = await db.collection('payments').where('uid', '==', uid).get()
  let paid = 0
  let back = 0
  for (const p of pays.docs) {
    const c = await charge(p.id)
    if (c?.status === 'paid') paid += c.paidAmount ?? c.amount
    back += c ? await refundedOf(p.id) : 0
  }
  const bs = await db.collection('bookings').where('uid', '==', uid).get()
  const active = bs.docs.filter((d) => d.get('status') === 'paid').reduce((a, d) => a + d.get('price'), 0)
  return { paid, place: active + (await credit(uid)) + back }
}

beforeEach(async () => {
  await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/demo-ma-beach/databases/(default)/documents`, { method: 'DELETE' })
  await db.doc('settings/courts').set({ open: true })
  await db.doc('courts/q1').set({ name: 'Quadra 1', price: 4000, active: true, order: 1 })
  await db.doc('courts/q2').set({ name: 'Quadra 2', price: 3000, active: true, order: 2 })
  await db.doc('courts/q3').set({ name: 'Quadra 3', price: 3000, active: true, order: 3 })
  await db.doc('courts/off').set({ name: 'Fechada', price: 3000, active: false, order: 9 })
  await person('ana')
  await person('bia')
})

describe('reservar', () => {
  it('guarda o horário, gera o Pix com o preço do servidor e confirma só quando paga', async () => {
    const r = await book('ana', slot('q1'), NOW)
    expect((await slotOf('q1')).s).toBe('h')
    expect(await get(`payments/${r.paymentId}`)).toMatchObject({ amount: 4000, status: 'pending', provider: 'simulated' })
    expect((await booking(r.bookingId)).status).toBe('pending')
    await checkPayment(r.paymentId!, NOW + MIN)
    expect((await booking(r.bookingId)).status).toBe('pending')
    await simulate('ana', r.paymentId!, NOW + MIN)
    expect((await booking(r.bookingId)).status).toBe('paid')
    expect(await slotOf('q1')).toMatchObject({ s: 'b', id: r.bookingId, u: null })
  })

  it('duas pessoas no mesmo horário ao mesmo tempo: só uma consegue', async () => {
    const rs = await Promise.allSettled([book('ana', slot('q2'), NOW), book('bia', slot('q2'), NOW)])
    expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const bs = await db.collection('bookings').where('status', '==', 'pending').get()
    expect(bs.size).toBe(1)
  })

  it('uma hora por dia por pessoa, mesmo clicando duas vezes ao mesmo tempo', async () => {
    const rs = await Promise.allSettled([book('ana', slot('q2'), NOW), book('ana', slot('q3'), NOW)])
    expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const ok = rs.find((r) => r.status === 'fulfilled') as PromiseFulfilledResult<{ paymentId: string | null }>
    await simulate('ana', ok.value.paymentId!, NOW)
    await expect(book('ana', slot('q1', D1, 21), NOW)).rejects.toThrow(/1 hora por dia/)
    await expect(book('ana', slot('q1', D2, 21), NOW)).resolves.toBeTruthy()
  })

  it('um pagamento em aberto por vez, mesmo em dias diferentes', async () => {
    await book('ana', slot('q2'), NOW)
    await expect(book('ana', slot('q2', D2), NOW)).rejects.toThrow(/pagamento em aberto/)
  })

  it('recusa quadra fechada, hora que passou, fora do horário, além de 7 dias e horário bloqueado', async () => {
    await expect(book('ana', slot('off'), NOW)).rejects.toThrow(/não está disponível/)
    await expect(book('ana', slot('nada'), NOW)).rejects.toThrow(/não está disponível/)
    await expect(book('ana', slot('q1', D1, 10), NOW)).rejects.toThrow(/já passou/)
    await expect(book('ana', slot('q1', D1, 6), NOW)).rejects.toThrow(/não existe/)
    await expect(book('ana', slot('q1', '2026-12-09'), NOW)).rejects.toThrow(/7 dias/)
    await block('adm', D1, [{ courtId: 'q1', hour: 19 }], 'Manutenção', NOW)
    await expect(book('ana', slot('q1'), NOW)).rejects.toThrow(/outra pessoa/)
    await unblock(D1, [{ courtId: 'q1', hour: 19 }])
    await expect(book('ana', slot('q1'), NOW)).resolves.toBeTruthy()
  })

  it('agendamento fechado recusa quem não é de teste', async () => {
    await db.doc('settings/courts').set({ open: false })
    await expect(book('ana', slot('q1'), NOW)).rejects.toThrow(/ainda não está aberto/)
    await db.doc('customers/ana').update({ tester: true })
    await expect(book('ana', slot('q1'), NOW)).resolves.toBeTruthy()
  })

  it('crédito paga tudo ou parte', async () => {
    await person('ana', 5000)
    const r = await book('ana', slot('q1'), NOW)
    expect(r.paymentId).toBeNull()
    expect((await booking(r.bookingId)).status).toBe('paid')
    expect(await credit('ana')).toBe(1000)
    const r2 = await book('ana', slot('q2', D2), NOW)
    expect((await get(`payments/${r2.paymentId}`)).amount).toBe(2000)
    expect(await credit('ana')).toBe(0)
  })
})

describe('pagamento', () => {
  it('não pagou a tempo: solta o horário e devolve o crédito usado', async () => {
    await person('ana', 1000)
    const r = await book('ana', slot('q2'), NOW)
    expect(await credit('ana')).toBe(0)
    await courtsTick(NOW + 14 * MIN)
    expect((await booking(r.bookingId)).status).toBe('pending')
    await courtsTick(NOW + 16 * MIN)
    expect((await booking(r.bookingId)).status).toBe('expired')
    expect(await slotOf('q2')).toBeUndefined()
    expect(await credit('ana')).toBe(1000)
    expect((await charge(r.paymentId!)).status).toBe('cancelled')
    await expect(book('bia', slot('q2'), NOW + 16 * MIN)).resolves.toBeTruthy()
  })

  it('pagou no último segundo e o aviso não chegou: a rotina confere antes de soltar', async () => {
    const r = await book('ana', slot('q2'), NOW)
    await payRemote(r.paymentId!)
    await courtsTick(NOW + 16 * MIN)
    expect((await booking(r.bookingId)).status).toBe('paid')
  })

  it('aviso repetido não duplica nada', async () => {
    const r = await booked('ana')
    await Promise.all([checkPayment(r.paymentId, NOW), checkPayment(r.paymentId, NOW), courtsTick(NOW + 60 * MIN)])
    const b = await booking(r.bookingId)
    expect(b.funds.pix).toEqual([{ paymentId: r.paymentId, amount: 3000 }])
    expect(await refundedOf(r.paymentId)).toBe(0)
  })

  it('pagamento atrasado: confirma se o horário segue livre', async () => {
    const r = await book('ana', slot('q2'), NOW)
    await courtsTick(NOW + 16 * MIN)
    await payRemote(r.paymentId!)
    await checkPayment(r.paymentId!, NOW + 17 * MIN)
    expect((await booking(r.bookingId)).status).toBe('paid')
    expect(await balance('ana')).toMatchObject({ paid: 3000, place: 3000 })
  })

  it('pagamento atrasado com o horário já de outra pessoa: devolve tudo e não mexe na outra', async () => {
    const r = await book('ana', slot('q2'), NOW)
    await courtsTick(NOW + 16 * MIN)
    const other = await booked('bia', slot('q2'), NOW + 17 * MIN)
    await payRemote(r.paymentId!)
    await checkPayment(r.paymentId!, NOW + 18 * MIN)
    expect(await refundedOf(r.paymentId!)).toBe(3000)
    expect((await slotOf('q2')).id).toBe(other.bookingId)
    await checkPayment(r.paymentId!, NOW + 19 * MIN)
    expect(await refundedOf(r.paymentId!)).toBe(3000)
  })

  it('valor pago diferente do cobrado: devolve e solta o horário', async () => {
    const r = await book('ana', slot('q1'), NOW)
    await payRemote(r.paymentId!, 100)
    await checkPayment(r.paymentId!, NOW)
    expect((await booking(r.bookingId)).status).toBe('expired')
    expect(await refundedOf(r.paymentId!)).toBe(100)
    expect(await slotOf('q1')).toBeUndefined()
  })

  it('desistir solta o horário; se já tinha pago, vale o pagamento', async () => {
    const r = await book('ana', slot('q2'), NOW)
    await expect(abandon('bia', r.paymentId!, NOW)).rejects.toThrow(/não encontrado/)
    await abandon('ana', r.paymentId!, NOW)
    expect((await booking(r.bookingId)).status).toBe('cancelled')
    expect(await slotOf('q2')).toBeUndefined()
    const r2 = await book('ana', slot('q2'), NOW)
    await payRemote(r2.paymentId!)
    await abandon('ana', r2.paymentId!, NOW)
    expect((await booking(r2.bookingId)).status).toBe('paid')
  })

  it('ninguém simula o pagamento de outra pessoa', async () => {
    const r = await book('ana', slot('q2'), NOW)
    await expect(simulate('bia', r.paymentId!, NOW)).rejects.toThrow(/não encontrado/)
  })
})

describe('cancelar', () => {
  it('até 1 hora antes: escolhe Pix de volta', async () => {
    const r = await booked('ana')
    expect(await cancel(r.bookingId, 'pix', { uid: 'ana', staff: false }, Date.parse('2026-12-01T18:00:00-03:00'))).toEqual({ pix: 3000, credit: 0 })
    expect(await refundedOf(r.paymentId)).toBe(3000)
    expect((await booking(r.bookingId)).refund).toEqual({ pix: 3000, credit: 0, pixDone: true })
    expect(await slotOf('q3')).toBeUndefined()
  })
  it('ou deixa de crédito', async () => {
    const r = await booked('ana')
    await cancel(r.bookingId, 'credit', { uid: 'ana', staff: false }, NOW)
    expect(await credit('ana')).toBe(3000)
    expect(await refundedOf(r.paymentId)).toBe(0)
  })
  it('depois do prazo não cancela, mas a equipe consegue (chuva)', async () => {
    const r = await booked('ana')
    const late = Date.parse('2026-12-01T18:01:00-03:00')
    await expect(cancel(r.bookingId, 'pix', { uid: 'ana', staff: false }, late)).rejects.toThrow(/1 hora/)
    await cancel(r.bookingId, 'pix', { uid: 'adm', staff: true }, late)
    expect(await refundedOf(r.paymentId)).toBe(3000)
  })
  it('cancelar duas vezes ao mesmo tempo devolve uma vez só', async () => {
    const r = await booked('ana')
    const rs = await Promise.allSettled([
      cancel(r.bookingId, 'pix', { uid: 'ana', staff: false }, NOW),
      cancel(r.bookingId, 'credit', { uid: 'ana', staff: false }, NOW),
    ])
    expect(rs.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
    expect(await balance('ana')).toMatchObject({ paid: 3000, place: 3000 })
  })
  it('ninguém cancela a reserva de outra pessoa', async () => {
    const r = await booked('ana')
    await expect(cancel(r.bookingId, 'pix', { uid: 'bia', staff: false }, NOW)).rejects.toThrow(/não encontrada/)
  })
  it('pagou parte com crédito: o Pix devolve só o que entrou por Pix e o resto volta como crédito', async () => {
    await person('ana', 1000)
    const r = await booked('ana')
    await cancel(r.bookingId, 'pix', { uid: 'ana', staff: false }, NOW)
    expect(await refundedOf(r.paymentId)).toBe(2000)
    expect(await credit('ana')).toBe(1000)
  })
})

describe('trocar', () => {
  it('mesmo preço: troca na hora, sem pagar', async () => {
    const r = await booked('ana', slot('q3'))
    expect(await change('ana', r.bookingId, slot('q2'), NOW)).toEqual({ bookingId: r.bookingId, paymentId: null })
    expect(await slotOf('q3')).toBeUndefined()
    expect(await slotOf('q2')).toMatchObject({ s: 'b', id: r.bookingId })
    expect((await booking(r.bookingId)).courtName).toBe('Quadra 2')
  })
  it('30 para 40: paga só a diferença e mantém a antiga até pagar', async () => {
    const r = await booked('ana', slot('q3'))
    const t = await change('ana', r.bookingId, slot('q1'), NOW)
    expect((await get(`payments/${t.paymentId}`)).amount).toBe(1000)
    expect((await slotOf('q3')).s).toBe('b')
    expect((await slotOf('q1')).s).toBe('h')
    await simulate('ana', t.paymentId!, NOW)
    expect(await slotOf('q3')).toBeUndefined()
    expect(await slotOf('q1')).toMatchObject({ s: 'b', id: r.bookingId, u: null })
    expect(await booking(r.bookingId)).toMatchObject({ price: 4000, change: null, courtId: 'q1' })
    await cancel(r.bookingId, 'pix', { uid: 'ana', staff: false }, NOW)
    expect(await refundedOf(r.paymentId)).toBe(3000)
    expect(await refundedOf(t.paymentId!)).toBe(1000)
  })
  it('não pagou a diferença: fica na quadra antiga', async () => {
    const r = await booked('ana', slot('q3'))
    await change('ana', r.bookingId, slot('q1'), NOW)
    await courtsTick(NOW + 16 * MIN)
    expect(await slotOf('q1')).toBeUndefined()
    expect((await slotOf('q3')).s).toBe('b')
    expect(await booking(r.bookingId)).toMatchObject({ status: 'paid', change: null, courtId: 'q3' })
  })
  it('pagou a diferença tarde demais: devolve só ela', async () => {
    const r = await booked('ana', slot('q3'))
    const t = await change('ana', r.bookingId, slot('q1'), NOW)
    await courtsTick(NOW + 16 * MIN)
    await payRemote(t.paymentId!)
    await checkPayment(t.paymentId!, NOW + 17 * MIN)
    expect(await refundedOf(t.paymentId!)).toBe(1000)
    expect(await balance('ana')).toMatchObject({ paid: 4000, place: 4000 })
  })
  it('40 para 30: a diferença vira crédito, e cancelar depois não devolve mais do que sobrou', async () => {
    const r = await booked('ana', slot('q1'))
    await change('ana', r.bookingId, slot('q2'), NOW)
    expect(await credit('ana')).toBe(1000)
    await cancel(r.bookingId, 'pix', { uid: 'ana', staff: false }, NOW)
    expect(await refundedOf(r.paymentId)).toBe(3000)
    expect(await credit('ana')).toBe(1000)
    expect(await balance('ana')).toMatchObject({ paid: 4000, place: 4000 })
  })
  it('usa o crédito na diferença', async () => {
    const r = await booked('ana', slot('q3'))
    await db.doc('customers/ana').update({ credit: 1500 })
    expect((await change('ana', r.bookingId, slot('q1'), NOW)).paymentId).toBeNull()
    expect(await credit('ana')).toBe(500)
  })
  it('para outro dia respeita 1 hora por dia e o prazo de 1 hora antes', async () => {
    const r = await booked('ana', slot('q3'))
    await booked('ana', slot('q3', D2))
    await expect(change('ana', r.bookingId, slot('q2', D2, 20), NOW)).rejects.toThrow(/1 hora por dia/)
    await expect(change('ana', r.bookingId, slot('q2', D1, 21), Date.parse('2026-12-01T18:30:00-03:00'))).rejects.toThrow(/1 hora/)
    await expect(change('bia', r.bookingId, slot('q2'), NOW)).rejects.toThrow(/não encontrada/)
  })
  it('horário ocupado: a troca falha e nada muda', async () => {
    const r = await booked('ana', slot('q3'))
    await booked('bia', slot('q2'))
    await expect(change('ana', r.bookingId, slot('q2'), NOW)).rejects.toThrow(/outra pessoa/)
    expect((await slotOf('q3')).id).toBe(r.bookingId)
  })
  it('cancelar com troca em aberto desfaz a troca e devolve tudo', async () => {
    const r = await booked('ana', slot('q3'))
    await change('ana', r.bookingId, slot('q1'), NOW)
    await cancel(r.bookingId, 'credit', { uid: 'ana', staff: false }, NOW)
    expect(await slotOf('q1')).toBeUndefined()
    expect(await slotOf('q3')).toBeUndefined()
    expect(await balance('ana')).toMatchObject({ paid: 3000, place: 3000 })
  })
})

describe('devolução e bloqueio', () => {
  it('devolução que falha fica na fila e é refeita sem pagar duas vezes', async () => {
    const r = await booked('ana')
    await payRemote(r.paymentId, 1) // provedor recusa: devolução maior que o pago
    await cancel(r.bookingId, 'pix', { uid: 'ana', staff: false }, NOW)
    const q = (await db.collection('refunds').get()).docs[0]
    expect(q.data()).toMatchObject({ status: 'pending', tries: 1, amount: 3000 })
    expect((await booking(r.bookingId)).refund.pixDone).toBe(false)
    await payRemote(r.paymentId, 3000)
    await Promise.all([processRefund(q.id), processRefund(q.id)])
    expect(await refundedOf(r.paymentId)).toBe(3000)
    expect((await booking(r.bookingId)).refund.pixDone).toBe(true)
  })
  it('bloquear pula os horários já reservados', async () => {
    await booked('ana', slot('q3'))
    expect(await block('adm', D1, [{ courtId: 'q3', hour: 19 }, { courtId: 'q3', hour: 20 }], '', NOW)).toEqual({ blocked: 1, skipped: 1 })
    expect((await slotOf('q3')).s).toBe('b')
  })
})
