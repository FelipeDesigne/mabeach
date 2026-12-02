import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../../functions/src/lib/firebase'
import { approve, attachReceipt, block, book, cancel, cancelChange, change, claimRefund, courtsTick, refuse, settleRefund, unblock } from '../../functions/src/courts/service'

/** Terça, 1/12/2026, 10h em Brasília. O relógio é passado para as funções. */
const NOW = Date.parse('2026-12-01T10:00:00-03:00')
const MIN = 60000
const D1 = '2026-12-01'
const D2 = '2026-12-02'
const slot = (courtId: string, date = D1, hour = 19) => ({ courtId, date, hour })
const req = (courtId: string, hours = 1, date = D1, hour = 19) => ({ courtId, date, hour, hours })

const get = async (path: string) => (await db.doc(path).get()).data() as Record<string, any>
const booking = (id: string) => get(`bookings/${id}`)
const credit = async (uid: string) => (await get(`customers/${uid}`)).credit as number
const slotOf = async (courtId: string, hour = 19, date = D1) => (await get(`courtDays/${date}`))?.slots?.[`${courtId}_${String(hour).padStart(2, '0')}`]
const refunds = async (bookingId: string) => (await db.collection('refunds').where('bookingId', '==', bookingId).get()).docs.map((d) => ({ id: d.id, ...d.data() }) as Record<string, any>)

async function person(uid: string, creditCents = 0) {
  await db.doc(`customers/${uid}`).set({ uid, name: `Pessoa ${uid}`, phone: '5543999990000', credit: creditCents })
}
/** Pedido já aceito pela equipe. */
async function confirmed(uid: string, r = req('q3'), now = NOW) {
  const out = await book(uid, r, now)
  if (out.status === 'pending') await approve('adm', out.bookingId)
  return out.bookingId
}

beforeEach(async () => {
  await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/demo-ma-beach/databases/(default)/documents`, { method: 'DELETE' })
  await db.doc('settings/courts').set({ open: true })
  await db.doc('settings/courtsPix').set({ keyType: 'phone', key: '+5543999998888', name: 'Carmen', city: 'Curitiba' })
  await db.doc('courts/q1').set({ name: 'Quadra 1', price: 4000, active: true, order: 1 })
  await db.doc('courts/q2').set({ name: 'Quadra 2', price: 3000, active: true, order: 2 })
  await db.doc('courts/q3').set({ name: 'Quadra 3', price: 3000, active: true, order: 3 })
  await db.doc('courts/off').set({ name: 'Fechada', price: 3000, active: false, order: 9 })
  await person('ana')
  await person('bia')
})

describe('pedido', () => {
  it('trava os horários na hora e gera o Pix com o valor e o código do pedido', async () => {
    const { bookingId, status } = await book('ana', req('q1', 3, D1, 18), NOW)
    expect(status).toBe('pending')
    const b = await booking(bookingId)
    expect(b).toMatchObject({ status: 'pending', hour: 18, hours: 3, price: 12000, waiting: true })
    expect(b.request.amount).toBe(12000)
    expect(b.request.code).toMatch(/^[A-Z2-9]{6}$/)
    expect(b.request.pix).toContain('5406120.00')
    expect(b.request.pix).toContain(`MAB${b.request.code}`)
    for (const h of [18, 19, 20]) expect(await slotOf('q1', h)).toMatchObject({ s: 'h', id: bookingId })
    expect(await slotOf('q1', 21)).toBeUndefined()
  })

  it('com o comprovante enviado, o horário não solta sozinho: só quando a equipe recusa ou o horário acaba', async () => {
    const { bookingId } = await book('ana', req('q2', 2), NOW)
    await attachReceipt('ana', bookingId, { path: 'receipts/ana/x.pdf', name: 'x.pdf', contentType: 'application/pdf' }, NOW + 5 * MIN)
    await courtsTick(Date.parse('2026-12-01T20:59:00-03:00'))
    expect((await booking(bookingId)).status).toBe('pending')
    expect((await slotOf('q2', 20)).s).toBe('h')
    await courtsTick(Date.parse('2026-12-01T21:00:00-03:00'))
    expect((await booking(bookingId)).status).toBe('expired')
    expect(await slotOf('q2', 19)).toBeUndefined()
  })

  it('duas pessoas no mesmo horário ao mesmo tempo: só uma consegue, mesmo com blocos que se cruzam', async () => {
    const rs = await Promise.allSettled([book('ana', req('q2', 2, D1, 18), NOW), book('bia', req('q2', 2, D1, 19), NOW)])
    expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    await expect(book('bia', req('q2', 1, D1, 19), NOW)).rejects.toThrow(/ocupado|reservado/)
  })

  it('várias horas e vários dias pela mesma pessoa, até 3 pedidos esperando', async () => {
    await book('ana', req('q1', 4, D1, 12), NOW)
    await book('ana', req('q2', 2, D1, 12), NOW)
    await book('ana', req('q3', 1, D2, 7), NOW)
    await expect(book('ana', req('q3', 1, D2, 9), NOW)).rejects.toThrow(/3 pedidos/)
  })

  it('recusa quadra fechada, hora que passou, depois das 23h, além de 7 dias e horário bloqueado', async () => {
    await expect(book('ana', req('off'), NOW)).rejects.toThrow(/não está disponível/)
    await expect(book('ana', req('q1', 1, D1, 10), NOW)).rejects.toThrow(/já passou/)
    await expect(book('ana', req('q1', 3, D1, 21), NOW)).rejects.toThrow(/23h/)
    await expect(book('ana', req('q1', 1, '2026-12-09'), NOW)).rejects.toThrow(/7 dias/)
    await block('adm', D1, [{ courtId: 'q1', hour: 20 }], 'Torneio', NOW)
    await expect(book('ana', req('q1', 2), NOW)).rejects.toThrow(/ocupado/)
    await unblock(D1, [{ courtId: 'q1', hour: 20 }])
    await expect(book('ana', req('q1', 2), NOW)).resolves.toBeTruthy()
  })

  it('agendamento fechado recusa quem não é de teste', async () => {
    await db.doc('settings/courts').set({ open: false })
    await expect(book('ana', req('q1'), NOW)).rejects.toThrow(/ainda não está aberto/)
    await db.doc('customers/ana').update({ tester: true })
    await expect(book('ana', req('q1'), NOW)).resolves.toBeTruthy()
  })

  it('crédito que cobre tudo confirma na hora; crédito parcial desconta do Pix', async () => {
    await person('ana', 5000)
    const a = await book('ana', req('q1'), NOW)
    expect(a.status).toBe('paid')
    expect((await slotOf('q1')).s).toBe('b')
    expect(await credit('ana')).toBe(1000)
    const b = await book('ana', req('q2', 1, D2), NOW)
    expect((await booking(b.bookingId)).request.amount).toBe(2000)
    expect(await credit('ana')).toBe(0)
  })

  it('sem chave Pix cadastrada o pedido sai sem o copia e cola', async () => {
    await db.doc('settings/courtsPix').delete()
    const { bookingId } = await book('ana', req('q1'), NOW)
    expect((await booking(bookingId)).request.pix).toBeNull()
  })
})

describe('equipe aceita e recusa', () => {
  it('aceitar confirma e ocupa de vez; aceitar de novo não faz nada', async () => {
    const { bookingId } = await book('ana', req('q1', 2), NOW)
    await approve('adm', bookingId)
    const b = await booking(bookingId)
    expect(b).toMatchObject({ status: 'paid', request: null, waiting: false, funds: { credit: 0, pix: 8000 } })
    expect(b.pendingUntil).toBeUndefined()
    expect(await slotOf('q1', 20)).toMatchObject({ s: 'b', id: bookingId })
    await expect(approve('adm', bookingId)).rejects.toThrow(/já foi resolvido/)
  })

  it('recusar solta os horários e devolve o crédito usado', async () => {
    await person('ana', 1000)
    const { bookingId } = await book('ana', req('q2', 2), NOW)
    await refuse('adm', bookingId, 'Pix não chegou')
    expect(await booking(bookingId)).toMatchObject({ status: 'refused', refusedReason: 'Pix não chegou', waiting: false })
    expect(await slotOf('q2', 19)).toBeUndefined()
    expect(await credit('ana')).toBe(1000)
    await expect(book('bia', req('q2', 2), NOW)).resolves.toBeTruthy()
  })

  it('aceitar e recusar ao mesmo tempo: só um vale', async () => {
    const { bookingId } = await book('ana', req('q2'), NOW)
    const rs = await Promise.allSettled([approve('adm', bookingId), refuse('adm', bookingId, '')])
    expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
  })
})

describe('cancelar', () => {
  it('pedido ainda não aceito: cancela; se disse que já pagou, vira devolução para a equipe conferir', async () => {
    const a = await book('ana', req('q2'), NOW)
    await cancel(a.bookingId, 'none', { uid: 'ana', staff: false }, NOW)
    expect(await refunds(a.bookingId)).toHaveLength(0)
    expect(await slotOf('q2')).toBeUndefined()
    const b = await book('ana', req('q2'), NOW)
    await cancel(b.bookingId, 'pix', { uid: 'ana', staff: false }, NOW)
    const [r] = await refunds(b.bookingId)
    expect(r).toMatchObject({ amount: 3000, kind: 'claimed', status: 'pending' })
    await settleRefund('adm', r.id, 'dismissed')
    expect((await booking(b.bookingId)).refund).toMatchObject({ pixDone: true, notReceived: true })
  })

  it('reserva aceita, até 1 hora antes: Pix de volta vira tarefa da equipe; crédito volta na hora', async () => {
    const a = await confirmed('ana', req('q3', 2))
    await cancel(a, 'pix', { uid: 'ana', staff: false }, Date.parse('2026-12-01T18:00:00-03:00'))
    const [r] = await refunds(a)
    expect(r).toMatchObject({ amount: 6000, kind: 'cancel', status: 'pending' })
    expect((await booking(a)).refund).toEqual({ pix: 6000, credit: 0, pixDone: false })
    await settleRefund('adm', r.id, 'done')
    expect((await booking(a)).refund.pixDone).toBe(true)
    const b = await confirmed('ana', req('q3', 1, D2))
    await cancel(b, 'credit', { uid: 'ana', staff: false }, NOW)
    expect(await credit('ana')).toBe(3000)
    expect(await refunds(b)).toHaveLength(0)
  })

  it('depois do prazo o cliente não cancela, a equipe sim (chuva)', async () => {
    const a = await confirmed('ana')
    const late = Date.parse('2026-12-01T18:01:00-03:00')
    await expect(cancel(a, 'pix', { uid: 'ana', staff: false }, late)).rejects.toThrow(/1 hora/)
    await cancel(a, 'credit', { uid: 'adm', staff: true }, late)
    expect(await credit('ana')).toBe(3000)
  })

  it('cancelar duas vezes ao mesmo tempo devolve uma vez só; ninguém cancela o de outra pessoa', async () => {
    const a = await confirmed('ana')
    await expect(cancel(a, 'pix', { uid: 'bia', staff: false }, NOW)).rejects.toThrow(/não encontrada/)
    const rs = await Promise.allSettled([cancel(a, 'pix', { uid: 'ana', staff: false }, NOW), cancel(a, 'credit', { uid: 'ana', staff: false }, NOW)])
    expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const back = (await refunds(a)).reduce((s, r) => s + r.amount, 0) + (await credit('ana'))
    expect(back).toBe(3000)
  })
})

describe('trocar de quadra', () => {
  it('mesmo valor troca na hora, com todas as horas', async () => {
    const a = await confirmed('ana', req('q3', 2))
    expect((await change('ana', a, slot('q2'), NOW)).waiting).toBe(false)
    expect(await slotOf('q3', 19)).toBeUndefined()
    expect(await slotOf('q3', 20)).toBeUndefined()
    expect(await slotOf('q2', 20)).toMatchObject({ s: 'b', id: a })
    expect(await booking(a)).toMatchObject({ courtName: 'Quadra 2', hours: 2, price: 6000 })
  })

  it('pode andar uma hora na mesma quadra, passando por cima do próprio horário', async () => {
    const a = await confirmed('ana', req('q3', 2))
    await change('ana', a, slot('q3', D1, 20), NOW)
    expect(await slotOf('q3', 19)).toBeUndefined()
    expect(await slotOf('q3', 20)).toMatchObject({ s: 'b', id: a })
    expect(await slotOf('q3', 21)).toMatchObject({ s: 'b', id: a })
  })

  it('mais barata: a diferença vira crédito, e cancelar depois não devolve mais do que sobrou', async () => {
    const a = await confirmed('ana', req('q1', 2))
    await change('ana', a, slot('q2'), NOW)
    expect(await credit('ana')).toBe(2000)
    await cancel(a, 'pix', { uid: 'ana', staff: false }, NOW)
    expect((await refunds(a))[0].amount).toBe(6000)
  })

  it('mais cara: guarda o novo horário, mantém o antigo e a equipe confirma a diferença', async () => {
    const a = await confirmed('ana', req('q3', 2))
    expect((await change('ana', a, slot('q1'), NOW)).waiting).toBe(true)
    const b = await booking(a)
    expect(b.change).toMatchObject({ courtId: 'q1', amount: 2000, price: 8000 })
    expect(b.change.pix).toContain('540520.00')
    expect((await slotOf('q3')).s).toBe('b')
    expect((await slotOf('q1')).s).toBe('h')
    await approve('adm', a)
    expect(await booking(a)).toMatchObject({ courtId: 'q1', price: 8000, change: null, waiting: false, funds: { credit: 0, pix: 8000 } })
    expect(await slotOf('q3')).toBeUndefined()
    expect(await slotOf('q1', 20)).toMatchObject({ s: 'b', id: a })
  })

  it('troca recusada ou desistida: fica como estava; se disse que pagou, vira devolução', async () => {
    const a = await confirmed('ana', req('q3'))
    await change('ana', a, slot('q1'), NOW)
    await refuse('adm', a, '')
    expect(await booking(a)).toMatchObject({ courtId: 'q3', status: 'paid', change: null })
    expect(await slotOf('q1')).toBeUndefined()
    await change('ana', a, slot('q1'), NOW)
    await expect(change('ana', a, slot('q2'), NOW)).rejects.toThrow(/troca esperando/)
    await expect(cancel(a, 'credit', { uid: 'ana', staff: false }, NOW)).rejects.toThrow(/troca esperando/)
    await cancelChange('ana', a, true)
    expect((await refunds(a))[0]).toMatchObject({ amount: 1000, kind: 'claimed' })
    expect(await slotOf('q1')).toBeUndefined()
    expect((await slotOf('q3')).s).toBe('b')
  })

  it('troca sem resposta até o novo horário começar: fica como estava', async () => {
    const a = await confirmed('ana', req('q3', 1, D2, 9))
    await change('ana', a, slot('q1', D1, 19), NOW)
    await courtsTick(Date.parse('2026-12-01T19:00:00-03:00'))
    expect(await booking(a)).toMatchObject({ courtId: 'q3', change: null, waiting: false })
    expect(await slotOf('q1')).toBeUndefined()
  })

  it('pedido ainda não aceito: troca na hora para o mesmo valor; outro valor pede para refazer', async () => {
    const { bookingId } = await book('ana', req('q3', 2), NOW)
    await change('ana', bookingId, slot('q2'), NOW)
    expect(await booking(bookingId)).toMatchObject({ status: 'pending', courtId: 'q2' })
    expect((await slotOf('q2', 20)).s).toBe('h')
    expect(await slotOf('q3', 19)).toBeUndefined()
    await expect(change('ana', bookingId, slot('q1'), NOW)).rejects.toThrow(/cancele o pedido/)
  })

  it('horário ocupado, prazo vencido ou reserva de outra pessoa: nada muda', async () => {
    const a = await confirmed('ana', req('q3'))
    await confirmed('bia', req('q2'))
    await expect(change('ana', a, slot('q2'), NOW)).rejects.toThrow(/reservado/)
    await expect(change('bia', a, slot('q1', D2), NOW)).rejects.toThrow(/não encontrada/)
    await expect(change('ana', a, slot('q1', D2), Date.parse('2026-12-01T18:30:00-03:00'))).rejects.toThrow(/1 hora/)
    expect((await slotOf('q3')).id).toBe(a)
  })
})

describe('bloqueio', () => {
  it('bloquear pula horários com pedido ou reserva', async () => {
    await book('ana', req('q3'), NOW)
    expect(await block('adm', D1, [{ courtId: 'q3', hour: 19 }, { courtId: 'q3', hour: 20 }], '', NOW)).toEqual({ blocked: 1, skipped: 1 })
    expect((await slotOf('q3')).s).toBe('h')
  })
})

describe('comprovante', () => {
  const file = (n = 'a') => ({ path: `receipts/ana/x-${n}.webp`, name: `comprovante-${n}.jpg`, contentType: 'image/webp' })
  it('fica preso ao pedido esperando; mandar de novo troca pelo mais novo e guarda o histórico', async () => {
    const { bookingId } = await book('ana', req('q1', 2), NOW)
    await attachReceipt('ana', bookingId, file('1'), NOW)
    await attachReceipt('ana', bookingId, file('2'), NOW + MIN)
    const b = await booking(bookingId)
    expect(b.request.receipt).toMatchObject({ name: 'comprovante-2.jpg', contentType: 'image/webp' })
    expect(b.receipts).toHaveLength(2)
    expect(b.receipts[0]).toMatchObject({ code: b.request.code, amount: 8000 })
    await approve('adm', bookingId)
    expect((await booking(bookingId)).receipts).toHaveLength(2)
  })
  it('na troca mais cara vai para a troca; pedido já resolvido ou de outra pessoa recusa', async () => {
    const a = await confirmed('ana', req('q3'))
    await expect(attachReceipt('ana', a, file(), NOW)).rejects.toThrow(/não está mais esperando/)
    await change('ana', a, slot('q1'), NOW)
    await attachReceipt('ana', a, file(), NOW)
    expect((await booking(a)).change.receipt.name).toBe('comprovante-a.jpg')
    await expect(attachReceipt('bia', a, file(), NOW)).rejects.toThrow(/não encontrado/)
  })
})

describe('prazo do comprovante', () => {
  const pdf = { path: 'receipts/ana/c.pdf', name: 'c.pdf', contentType: 'application/pdf' }
  it('sem comprovante em 30 minutos, o pedido sai sozinho e os horários ficam livres', async () => {
    const { bookingId } = await book('ana', req('q1', 2), NOW)
    expect((await booking(bookingId)).request.receiptDue.toMillis()).toBe(NOW + 30 * MIN)
    await courtsTick(NOW + 29 * MIN)
    expect((await booking(bookingId)).status).toBe('pending')
    await courtsTick(NOW + 30 * MIN)
    expect(await booking(bookingId)).toMatchObject({ status: 'expired', expiredReason: 'no_receipt', waiting: false })
    expect(await slotOf('q1', 20)).toBeUndefined()
    await expect(attachReceipt('ana', bookingId, pdf, NOW + 31 * MIN)).rejects.toThrow(/não está mais esperando/)
  })
  it('o prazo segue configurável e vale também depois de trocar de quadra', async () => {
    await db.doc('settings/courts').set({ open: true, receiptMinutes: 60 })
    const { bookingId } = await book('ana', req('q3'), NOW)
    await change('ana', bookingId, slot('q2'), NOW + 10 * MIN)
    await courtsTick(NOW + 59 * MIN)
    expect((await booking(bookingId)).status).toBe('pending')
    await courtsTick(NOW + 60 * MIN)
    expect((await booking(bookingId)).status).toBe('expired')
  })
  it('sem chave Pix cadastrada não há prazo (o pagamento é combinado à parte)', async () => {
    await db.doc('settings/courtsPix').delete()
    const { bookingId } = await book('ana', req('q1'), NOW)
    expect((await booking(bookingId)).request.receiptDue).toBeNull()
    await courtsTick(NOW + 2 * 60 * MIN)
    expect((await booking(bookingId)).status).toBe('pending')
  })
  it('cancelado por falta de comprovante mas a pessoa diz que pagou: vira devolução uma vez só', async () => {
    const { bookingId } = await book('ana', req('q1'), NOW)
    await courtsTick(NOW + 30 * MIN)
    await expect(claimRefund('bia', bookingId)).rejects.toThrow(/não encontrado/)
    await claimRefund('ana', bookingId)
    await claimRefund('ana', bookingId)
    const list = await refunds(bookingId)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ amount: 4000, kind: 'claimed' })
    expect((await booking(bookingId)).refund).toMatchObject({ pix: 4000, pixDone: false })
    const other = await book('ana', req('q2'), NOW)
    await refuse('adm', other.bookingId, '')
    await expect(claimRefund('ana', other.bookingId)).rejects.toThrow(/Fale com o MA Beach/)
  })
  it('troca mais cara sem comprovante no prazo: fica como estava e avisa o motivo', async () => {
    const a = await confirmed('ana', req('q3', 1, D2, 9))
    await change('ana', a, slot('q1', D2, 9), NOW)
    await courtsTick(NOW + 30 * MIN)
    expect(await booking(a)).toMatchObject({ courtId: 'q3', change: null, lastChangeRefused: 'O prazo para enviar o comprovante acabou' })
  })
})
