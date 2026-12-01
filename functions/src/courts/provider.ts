import { FieldValue } from 'firebase-admin/firestore'
import { randomBytes } from 'node:crypto'
import { db } from '../lib/firebase'

/**
 * Encaixe do pagamento. Hoje só existe o simulado; para o Mercado Pago (ou outro), criar um arquivo com estas
 * mesmas quatro operações e escolher em `paymentProvider()`. O resto do sistema não muda.
 * Passo a passo em `docs/PROMPT-MERCADO-PAGO.md`.
 */
export type PixCharge = { providerId: string; qrText: string }
export type ProviderStatus = { status: 'pending' | 'paid' | 'cancelled'; paidAmount: number }

export interface PaymentProvider {
  name: 'simulated' | 'mercadopago'
  /** Cria a cobrança. `paymentId` é também a chave de idempotência: chamar de novo não cobra duas vezes. */
  createPix(input: { paymentId: string; amount: number; description: string; expiresAt: number }): Promise<PixCharge>
  /** Situação real da cobrança, consultada no provedor (nunca confiar só no aviso recebido). */
  getStatus(providerId: string): Promise<ProviderStatus>
  /** Cancela a cobrança que não foi paga. */
  cancel(providerId: string): Promise<void>
  /** Devolve `amount` (parcial ou total). `refundId` é a chave de idempotência. */
  refund(providerId: string, amount: number, refundId: string): Promise<void>
}

/** Cobranças de mentira guardadas em `simCharges` (o app não lê nem escreve). */
const simulated: PaymentProvider = {
  name: 'simulated',
  async createPix({ paymentId, amount }) {
    const providerId = `sim${paymentId}`
    await db.collection('simCharges').doc(providerId).set({ amount, status: 'pending', refunds: {}, createdAt: FieldValue.serverTimestamp() })
    return { providerId, qrText: `MABEACH-SIMULACAO-${paymentId}-${randomBytes(4).toString('hex')}` }
  },
  async getStatus(providerId) {
    const snap = await db.collection('simCharges').doc(providerId).get()
    const status = (snap.get('status') as ProviderStatus['status'] | undefined) ?? 'cancelled'
    return { status, paidAmount: status === 'paid' ? Number(snap.get('paidAmount') ?? snap.get('amount')) : 0 }
  },
  async cancel(providerId) {
    const ref = db.collection('simCharges').doc(providerId)
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      if (snap.get('status') === 'paid') throw new Error('already_paid')
      tx.set(ref, { status: 'cancelled' }, { merge: true })
    })
  },
  async refund(providerId, amount, refundId) {
    const ref = db.collection('simCharges').doc(providerId)
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      const refunds = (snap.get('refunds') as Record<string, number> | undefined) ?? {}
      if (refunds[refundId]) return
      const done = Object.values(refunds).reduce((a, b) => a + b, 0)
      if (snap.get('status') !== 'paid' || done + amount > Number(snap.get('paidAmount') ?? snap.get('amount'))) throw new Error('refund_over_paid')
      tx.set(ref, { refunds: { [refundId]: amount } }, { merge: true })
    })
  },
}

/** Marca a cobrança simulada como paga (só o botão "Simular pagamento" chama). */
export async function simulatePaid(providerId: string) {
  const ref = db.collection('simCharges').doc(providerId)
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    if (snap.exists && snap.get('status') === 'pending') tx.update(ref, { status: 'paid', paidAmount: snap.get('amount') })
  })
}

export const paymentProvider = (): PaymentProvider => simulated
export const providerByName = (name: string): PaymentProvider => {
  if (name === 'simulated') return simulated
  throw new Error('unknown_provider')
}

export const inEmulator = () => process.env.FUNCTIONS_EMULATOR === 'true' || !!process.env.FIRESTORE_EMULATOR_HOST
/** Celulares (com 55 e DDD, separados por vírgula) que testam o agendamento no site antes de abrir. */
export const isTestPhone = (phone: string) =>
  (process.env.COURTS_TEST_PHONES ?? '')
    .split(',')
    .map((s) => s.replace(/\D/g, ''))
    .filter(Boolean)
    .includes(phone)
