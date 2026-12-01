import { describe, expect, it } from 'vitest'
import { addDays, canStillChange, dateOf, DEFAULT_COURTS, isFree, normalizePhone, refundPlan, slotProblem, slotStart, splitPrice, takeFromFunds, totalFunds, weakPassword } from './rules'

const at = (iso: string) => Date.parse(`${iso}-03:00`)

describe('dias e horários (Brasília)', () => {
  it('vira o dia à meia-noite de Brasília, não de Londres', () => {
    expect(dateOf(at('2026-12-01T23:59:00'))).toBe('2026-12-01')
    expect(dateOf(at('2026-12-02T00:00:00'))).toBe('2026-12-02')
    expect(addDays('2026-12-28', 7)).toBe('2027-01-04')
    expect(slotStart('2026-12-01', 7)).toBe(at('2026-12-01T07:00:00'))
  })
  it('só deixa agendar das 7h às 22h (último termina às 23h), no futuro e até 7 dias', () => {
    const now = at('2026-12-01T10:30:00')
    const p = (d: string, h: number) => slotProblem(DEFAULT_COURTS, d, h, now)
    expect(p('2026-12-01', 11)).toBeNull()
    expect(p('2026-12-01', 22)).toBeNull()
    expect(p('2026-12-08', 7)).toBeNull()
    expect(p('2026-12-01', 10)).toMatch(/já passou/)
    expect(p('2026-12-09', 7)).toMatch(/7 dias/)
    expect(p('2026-12-02', 6)).toMatch(/não existe/)
    expect(p('2026-12-02', 23)).toMatch(/não existe/)
    expect(p('2026-02-31', 10)).toMatch(/não existe/)
  })
  it('cancela até 1 hora antes, exatamente 1 hora ainda vale', () => {
    const start = at('2026-12-01T19:00:00')
    expect(canStillChange(DEFAULT_COURTS, start, at('2026-12-01T18:00:00'))).toBe(true)
    expect(canStillChange(DEFAULT_COURTS, start, at('2026-12-01T18:00:01'))).toBe(false)
  })
  it('horário guardado só solta depois da folga', () => {
    expect(isFree(undefined, 0)).toBe(true)
    expect(isFree({ s: 'h', id: 'a', u: 1000 }, 1000)).toBe(false)
    expect(isFree({ s: 'h', id: 'a', u: 1000 }, 1000 + 3 * 60000)).toBe(true)
    expect(isFree({ s: 'b', id: 'a', u: null }, 9e15)).toBe(false)
    expect(isFree({ s: 'x', id: null, u: null }, 9e15)).toBe(false)
  })
})

describe('dinheiro', () => {
  it('usa o crédito primeiro e o resto no Pix', () => {
    expect(splitPrice(3000, 0)).toEqual({ fromCredit: 0, fromPix: 3000 })
    expect(splitPrice(3000, 1000)).toEqual({ fromCredit: 1000, fromPix: 2000 })
    expect(splitPrice(3000, 9000)).toEqual({ fromCredit: 3000, fromPix: 0 })
    expect(splitPrice(3000, -5)).toEqual({ fromCredit: 0, fromPix: 3000 })
  })
  it('troca para mais barata tira do crédito usado e depois do último Pix', () => {
    const f = { credit: 500, pix: [{ paymentId: 'a', amount: 3000 }, { paymentId: 'b', amount: 500 }] }
    const after = takeFromFunds(f, 1200)
    expect(after).toEqual({ credit: 0, pix: [{ paymentId: 'a', amount: 2800 }] })
    expect(totalFunds(after)).toBe(totalFunds(f) - 1200)
    expect(() => takeFromFunds(f, 99999)).toThrow()
  })
  it('devolução por Pix nunca passa do que entrou por Pix', () => {
    const f = { credit: 1000, pix: [{ paymentId: 'a', amount: 2000 }] }
    expect(refundPlan(f, 'pix')).toEqual({ pix: [{ paymentId: 'a', amount: 2000 }], credit: 1000 })
    expect(refundPlan(f, 'credit')).toEqual({ pix: [], credit: 3000 })
  })
})

describe('conta', () => {
  it('aceita celular com ou sem +55 e recusa o resto', () => {
    expect(normalizePhone('(43) 99999-8888')).toBe('5543999998888')
    expect(normalizePhone('+55 43 99999 8888')).toBe('5543999998888')
    expect(normalizePhone('4333334444')).toBeNull()
    expect(normalizePhone('999998888')).toBeNull()
  })
  it('recusa senha óbvia', () => {
    for (const p of ['111111', '123456', '654321', '999998888']) expect(weakPassword(p, '5543999998888')).toBe(true)
    expect(weakPassword('482913', '5543999998888')).toBe(false)
  })
})
