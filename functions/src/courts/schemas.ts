import { z } from 'zod'

const docId = z.string().regex(/^[A-Za-z0-9]{3,40}$/)
const uid = z.string().min(1).max(128)
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const hour = z.number().int().min(0).max(23)
const slot = { courtId: docId, date, hour }
const slotList = z.array(z.object({ courtId: docId, hour }).strict()).min(1).max(200)
const refund = z.enum(['pix', 'credit'])

/** Tudo o que o cliente pode pedir: só identificadores e horários, nunca preço. */
export const customerSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('signUp'), name: z.string().trim().min(2).max(60), phone: z.string().max(25), password: z.string().min(6).max(100) }).strict(),
  z.object({ action: z.literal('book'), ...slot }).strict(),
  z.object({ action: z.literal('change'), bookingId: docId, ...slot }).strict(),
  z.object({ action: z.literal('cancel'), bookingId: docId, refund }).strict(),
  z.object({ action: z.literal('abandon'), paymentId: docId }).strict(),
  z.object({ action: z.literal('check'), paymentId: docId }).strict(),
  z.object({ action: z.literal('simulate'), paymentId: docId }).strict(),
])

export const courtsAdminSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('block'), date, slots: slotList, note: z.string().trim().max(80) }).strict(),
  z.object({ action: z.literal('unblock'), date, slots: slotList }).strict(),
  z.object({ action: z.literal('cancel'), bookingId: docId, refund }).strict(),
  z.object({ action: z.literal('resetPassword'), uid }).strict(),
  z.object({ action: z.literal('retryRefund'), refundId: docId }).strict(),
])
