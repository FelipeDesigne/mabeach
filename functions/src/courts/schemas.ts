import { z } from 'zod'

const docId = z.string().regex(/^[A-Za-z0-9]{3,40}$/)
const uid = z.string().min(1).max(128)
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const hour = z.number().int().min(0).max(23)
const slot = { courtId: docId, date, hour }
const slotList = z.array(z.object({ courtId: docId, hour }).strict()).min(1).max(200)

/** Tudo o que o cliente pode pedir: só identificadores e horários, nunca preço. Sempre horas cheias. */
export const customerSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('signUp'), name: z.string().trim().min(2).max(60), phone: z.string().max(25), password: z.string().min(6).max(100) }).strict(),
  z.object({ action: z.literal('book'), ...slot, hours: z.number().int().min(1).max(24) }).strict(),
  z.object({ action: z.literal('change'), bookingId: docId, ...slot }).strict(),
  z.object({ action: z.literal('cancel'), bookingId: docId, refund: z.enum(['pix', 'credit', 'none']) }).strict(),
  z.object({ action: z.literal('cancelChange'), bookingId: docId, paid: z.boolean() }).strict(),
  // Comprovante já enviado para receipts/{uid}/: o servidor confere o arquivo antes de prender ao pedido.
  z.object({ action: z.literal('claimRefund'), bookingId: docId }).strict(),
  z.object({ action: z.literal('attachReceipt'), bookingId: docId, path: z.string().max(200), name: z.string().trim().max(120) }).strict(),
])

const pixKeyType = z.enum(['phone', 'email', 'cpf', 'cnpj', 'random'])

export const courtsAdminSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve'), bookingId: docId }).strict(),
  z.object({ action: z.literal('refuse'), bookingId: docId, reason: z.string().trim().max(120) }).strict(),
  z.object({ action: z.literal('refundDone'), refundId: docId }).strict(),
  z.object({ action: z.literal('refundNotReceived'), refundId: docId }).strict(),
  z.object({ action: z.literal('block'), date, slots: slotList, note: z.string().trim().max(80) }).strict(),
  z.object({ action: z.literal('unblock'), date, slots: slotList }).strict(),
  z.object({ action: z.literal('cancel'), bookingId: docId, refund: z.enum(['pix', 'credit']) }).strict(),
  z.object({ action: z.literal('resetPassword'), uid }).strict(),
  // Chave Pix de quem recebe: o servidor confere o formato antes de gravar.
  z.object({ action: z.literal('savePix'), keyType: pixKeyType, key: z.string().trim().max(80), name: z.string().trim().min(2).max(60), city: z.string().trim().min(2).max(40) }).strict(),
])

