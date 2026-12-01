// As mesmas regras de horário e dinheiro do servidor (só cálculo, sem banco). Quem decide é sempre o servidor.
export { addDays, canStillChange, dateOf, DEFAULT_COURTS, isFree, normalizePhone, refundPlan, slotKey, slotProblem, slotStart, splitPrice, totalFunds } from '../../../functions/src/courts/rules'
export type { CourtsSettings, Funds, Slot, Slots } from '../../../functions/src/courts/rules'
