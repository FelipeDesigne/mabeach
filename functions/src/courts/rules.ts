/**
 * Regras das quadras sem banco nem rede: horários, prazos e contas de dinheiro (sempre em centavos).
 * Tudo aqui é coberto por `rules.test.ts`.
 */
export type CourtsSettings = {
  /** Agendamento aberto para o público. */
  open: boolean
  /** Primeiro e último horário de início (7 e 22 = das 7h às 8h até das 22h às 23h). */
  firstHour: number
  lastHour: number
  /** Com quantos dias de antecedência dá para agendar. */
  windowDays: number
  /** Cancelar ou trocar só até tantos minutos antes. */
  cancelLimitMin: number
  /** Minutos para mandar o comprovante depois de pedir; sem ele, o pedido é cancelado sozinho. */
  receiptMinutes: number
}

export const DEFAULT_COURTS: CourtsSettings = { open: false, firstHour: 7, lastHour: 22, windowDays: 7, cancelLimitMin: 60, receiptMinutes: 30 }

/** Quantos pedidos cada pessoa pode ter esperando a confirmação ao mesmo tempo (cada pedido pode ter várias horas). */
export const MAX_OPEN_REQUESTS = 3

/** Situação de um horário em `courtDays/{data}`: h = pedido esperando a confirmação, b = reservado, x = bloqueado pela equipe. */
export type Slot = { s: 'h' | 'b' | 'x'; id: string | null; u: number | null }
export type Slots = Record<string, Slot | undefined>

/** Brasília é sempre UTC-3 (sem horário de verão). */
const OFFSET = '-03:00'
const HOUR_MS = 3600000

export const slotKey = (courtId: string, hour: number) => `${courtId}_${String(hour).padStart(2, '0')}`
export const slotStart = (date: string, hour: number) => Date.parse(`${date}T${String(hour).padStart(2, '0')}:00:00${OFFSET}`)
/** As horas de um bloco: das 9h, 3 horas -> [9, 10, 11]. */
export const hoursOf = (hour: number, count: number) => Array.from({ length: count }, (_, i) => hour + i)
/** Data de Brasília (AAAA-MM-DD) de um instante. */
export const dateOf = (ms: number) => new Date(ms - 3 * HOUR_MS).toISOString().slice(0, 10)
export const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 24 * HOUR_MS).toISOString().slice(0, 10)

export function isRealDate(date: string) {
  const t = Date.parse(`${date}T12:00:00Z`)
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === date
}

/** O horário está livre? Pedido esperando a confirmação continua ocupando o horário. */
export const isFree = (slot: Slot | undefined) => !slot

/** Motivo de não poder agendar este bloco (null = pode). Sempre horas cheias, de 1 em 1 hora. */
export function slotProblem(s: CourtsSettings, date: string, hour: number, count: number, now: number): string | null {
  if (!isRealDate(date) || !Number.isInteger(hour) || !Number.isInteger(count) || count < 1) return 'Esse horário não existe.'
  if (hour < s.firstHour || hour + count - 1 > s.lastHour) return `Os horários vão das ${s.firstHour}h às ${s.lastHour + 1}h.`
  if (slotStart(date, hour) <= now) return 'Esse horário já passou.'
  if (date > addDays(dateOf(now), s.windowDays)) return `Só dá para agendar com até ${s.windowDays} dias de antecedência.`
  return null
}

/** Ainda dá tempo de cancelar ou trocar? */
export const canStillChange = (s: CourtsSettings, startMs: number, now: number) => startMs - now >= s.cancelLimitMin * 60000

/** Divide o valor entre o crédito da pessoa e o Pix. */
export function splitPrice(price: number, credit: number) {
  const fromCredit = Math.min(Math.max(0, credit), price)
  return { fromCredit, fromPix: price - fromCredit }
}

/** De onde veio o dinheiro de uma reserva confirmada: crédito usado e Pix recebido. A soma é sempre o valor da reserva. */
export type Funds = { credit: number; pix: number }
export const totalFunds = (f: Funds) => f.credit + f.pix

/** Troca para uma quadra mais barata: a diferença vira crédito, tirando primeiro do crédito usado e depois do Pix. */
export function takeFromFunds(f: Funds, amount: number): Funds {
  if (amount > totalFunds(f)) throw new Error('funds_underflow')
  const fromCredit = Math.min(f.credit, amount)
  return { credit: f.credit - fromCredit, pix: f.pix - (amount - fromCredit) }
}

/** Cancelamento: o que volta por Pix (nunca mais do que entrou por Pix) e o que volta como crédito. */
export function refundPlan(f: Funds, method: 'pix' | 'credit') {
  return method === 'pix' ? { pix: f.pix, credit: f.credit } : { pix: 0, credit: totalFunds(f) }
}

/** Celular brasileiro -> "5543999998888". Aceita com ou sem +55, espaços e traços. Null se não for celular. */
export function normalizePhone(raw: string): string | null {
  let d = raw.replace(/\D/g, '')
  if (d.startsWith('55') && d.length === 13) d = d.slice(2)
  return /^[1-9][1-9]9\d{8}$/.test(d) ? `55${d}` : null
}

/** Senhas que qualquer um adivinha: sequências, tudo igual ou o próprio celular. */
export function weakPassword(password: string, phone: string) {
  if (/^(.)\1+$/.test(password)) return true
  if ('01234567890123456789'.includes(password) || '98765432109876543210'.includes(password)) return true
  return /^\d+$/.test(password) && phone.includes(password)
}
