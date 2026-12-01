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
  /** Quanto tempo o horário fica guardado esperando o Pix. */
  holdMin: number
  /** Quantos horários cada pessoa pode ter por dia. */
  maxPerDay: number
}

export const DEFAULT_COURTS: CourtsSettings = { open: false, firstHour: 7, lastHour: 22, windowDays: 7, cancelLimitMin: 60, holdMin: 15, maxPerDay: 1 }

/** Situação de um horário em `courtDays/{data}`: h = guardado esperando o Pix, b = reservado, x = bloqueado pela equipe. */
export type Slot = { s: 'h' | 'b' | 'x'; id: string | null; u: number | null }
export type Slots = Record<string, Slot | undefined>

/** Brasília é sempre UTC-3 (sem horário de verão). */
const OFFSET = '-03:00'
const HOUR_MS = 3600000
/** Folga para o servidor conferir o Pix antes de soltar um horário guardado. */
const HOLD_GRACE_MS = 3 * 60000

export const slotKey = (courtId: string, hour: number) => `${courtId}_${String(hour).padStart(2, '0')}`
export const slotStart = (date: string, hour: number) => Date.parse(`${date}T${String(hour).padStart(2, '0')}:00:00${OFFSET}`)
/** Data de Brasília (AAAA-MM-DD) de um instante. */
export const dateOf = (ms: number) => new Date(ms - 3 * HOUR_MS).toISOString().slice(0, 10)
export const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 24 * HOUR_MS).toISOString().slice(0, 10)

export function isRealDate(date: string) {
  const t = Date.parse(`${date}T12:00:00Z`)
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === date
}

/** O horário está livre? Um horário guardado só é solto depois da folga. */
export const isFree = (slot: Slot | undefined, now: number) => !slot || (slot.s === 'h' && (slot.u ?? 0) + HOLD_GRACE_MS <= now)

/** Motivo de não poder agendar este dia e hora (null = pode). */
export function slotProblem(s: CourtsSettings, date: string, hour: number, now: number): string | null {
  if (!isRealDate(date) || hour < s.firstHour || hour > s.lastHour) return 'Esse horário não existe.'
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

/** De onde veio o dinheiro de uma reserva: crédito usado e cada Pix pago. A soma é sempre o valor da reserva. */
export type Funds = { credit: number; pix: { paymentId: string; amount: number }[] }
export const totalFunds = (f: Funds) => f.credit + f.pix.reduce((a, p) => a + p.amount, 0)

/** Troca para uma quadra mais barata: a diferença vira crédito, tirando primeiro do crédito usado e depois do último Pix. */
export function takeFromFunds(f: Funds, amount: number): Funds {
  let left = amount
  const fromCredit = Math.min(f.credit, left)
  left -= fromCredit
  const pix = [...f.pix].reverse().map((p) => {
    const take = Math.min(p.amount, left)
    left -= take
    return { ...p, amount: p.amount - take }
  })
  if (left > 0) throw new Error('funds_underflow')
  return { credit: f.credit - fromCredit, pix: pix.reverse().filter((p) => p.amount > 0) }
}

/** Cancelamento: o que volta por Pix (nunca mais do que entrou por Pix) e o que volta como crédito. */
export function refundPlan(f: Funds, method: 'pix' | 'credit') {
  return method === 'pix' ? { pix: f.pix.filter((p) => p.amount > 0), credit: f.credit } : { pix: [], credit: totalFunds(f) }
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
