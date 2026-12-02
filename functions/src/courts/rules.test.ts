import { describe, expect, it } from 'vitest'
import { addDays, canStillChange, dateOf, DEFAULT_COURTS, hoursOf, isFree, normalizePhone, refundPlan, slotProblem, slotStart, splitPrice, takeFromFunds, totalFunds, weakPassword } from './rules'
import { brCode, crc16, normalizePixKey } from './pix'

const at = (iso: string) => Date.parse(`${iso}-03:00`)

describe('dias e horários (Brasília)', () => {
  it('vira o dia à meia-noite de Brasília, não de Londres', () => {
    expect(dateOf(at('2026-12-01T23:59:00'))).toBe('2026-12-01')
    expect(dateOf(at('2026-12-02T00:00:00'))).toBe('2026-12-02')
    expect(addDays('2026-12-28', 7)).toBe('2027-01-04')
    expect(slotStart('2026-12-01', 7)).toBe(at('2026-12-01T07:00:00'))
    expect(hoursOf(9, 3)).toEqual([9, 10, 11])
  })
  it('horas cheias, das 7h às 23h, no futuro e até 7 dias; várias horas seguidas', () => {
    const now = at('2026-12-01T10:30:00')
    const p = (d: string, h: number, n = 1) => slotProblem(DEFAULT_COURTS, d, h, n, now)
    expect(p('2026-12-01', 11)).toBeNull()
    expect(p('2026-12-01', 22)).toBeNull()
    expect(p('2026-12-01', 20, 3)).toBeNull()
    expect(p('2026-12-01', 21, 3)).toMatch(/23h/)
    expect(p('2026-12-08', 7, 16)).toBeNull()
    expect(p('2026-12-01', 10)).toMatch(/já passou/)
    expect(p('2026-12-09', 7)).toMatch(/7 dias/)
    expect(p('2026-12-02', 6)).toMatch(/7h/)
    expect(p('2026-12-02', 9.5)).toMatch(/não existe/)
    expect(p('2026-12-02', 9, 0)).toMatch(/não existe/)
    expect(p('2026-02-31', 10)).toMatch(/não existe/)
  })
  it('cancela até 1 hora antes, exatamente 1 hora ainda vale', () => {
    const start = at('2026-12-01T19:00:00')
    expect(canStillChange(DEFAULT_COURTS, start, at('2026-12-01T18:00:00'))).toBe(true)
    expect(canStillChange(DEFAULT_COURTS, start, at('2026-12-01T18:00:01'))).toBe(false)
  })
  it('pedido esperando a confirmação continua ocupando o horário', () => {
    expect(isFree(undefined)).toBe(true)
    expect(isFree({ s: 'h', id: 'a', u: null })).toBe(false)
    expect(isFree({ s: 'b', id: 'a', u: null })).toBe(false)
    expect(isFree({ s: 'x', id: null, u: null })).toBe(false)
  })
})

describe('dinheiro', () => {
  it('usa o crédito primeiro e o resto no Pix', () => {
    expect(splitPrice(3000, 0)).toEqual({ fromCredit: 0, fromPix: 3000 })
    expect(splitPrice(3000, 1000)).toEqual({ fromCredit: 1000, fromPix: 2000 })
    expect(splitPrice(3000, 9000)).toEqual({ fromCredit: 3000, fromPix: 0 })
    expect(splitPrice(3000, -5)).toEqual({ fromCredit: 0, fromPix: 3000 })
  })
  it('troca para mais barata tira do crédito usado e depois do Pix', () => {
    const f = { credit: 500, pix: 3500 }
    expect(takeFromFunds(f, 1200)).toEqual({ credit: 0, pix: 2800 })
    expect(totalFunds(takeFromFunds(f, 1200))).toBe(totalFunds(f) - 1200)
    expect(() => takeFromFunds(f, 99999)).toThrow()
  })
  it('devolução por Pix nunca passa do que entrou por Pix', () => {
    const f = { credit: 1000, pix: 2000 }
    expect(refundPlan(f, 'pix')).toEqual({ pix: 2000, credit: 1000 })
    expect(refundPlan(f, 'credit')).toEqual({ pix: 0, credit: 3000 })
  })
})

describe('Pix copia e cola', () => {
  it('CRC do padrão', () => {
    expect(crc16('123456789')).toBe('29B1')
  })
  it('igual ao exemplo do manual do Banco Central', () => {
    expect(brCode({ key: '123e4567-e12b-12d1-a456-426655440000', name: 'Fulano de Tal', city: 'BRASILIA', amount: 0 })).toBe(
      '00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D',
    )
  })
  it('com valor, código do pedido, nome sem acento e no tamanho certo', () => {
    const code = brCode({ key: '+5543999998888', name: 'Carmen Lúcia da Conceição Silva', city: 'São José dos Pinhais', amount: 9000, txid: 'MAB7K2Q' })
    expect(code).toContain('540590.00')
    expect(code).toContain('5925Carmen Lucia da Conceicao')
    expect(code).toContain('6015Sao Jose dos Pi62')
    expect(code).toContain('62110507MAB7K2Q')
    expect(code.slice(-4)).toBe(crc16(code.slice(0, -4)))
  })
  it('confere a chave pelo tipo', () => {
    expect(normalizePixKey('phone', '(43) 99999-8888')).toBe('+5543999998888')
    expect(normalizePixKey('phone', '+55 43 99999-8888')).toBe('+5543999998888')
    expect(normalizePixKey('cpf', '123.456.789-09')).toBe('12345678909')
    expect(normalizePixKey('cpf', '123')).toBeNull()
    expect(normalizePixKey('email', 'Carmen@Exemplo.com')).toBe('carmen@exemplo.com')
    expect(normalizePixKey('email', 'carmen')).toBeNull()
    expect(normalizePixKey('random', '123E4567-E12B-12D1-A456-426655440000')).toBe('123e4567-e12b-12d1-a456-426655440000')
    expect(normalizePixKey('random', 'abc')).toBeNull()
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
