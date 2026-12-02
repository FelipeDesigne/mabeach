import type { Timestamp } from 'firebase/firestore'
import { DEFAULT_COURTS, type CourtsSettings, type Funds, type Slots } from './rules'

export type CourtsConfig = CourtsSettings & { contactWhatsapp: string }
export const DEFAULT_CONFIG: CourtsConfig = { ...DEFAULT_COURTS, contactWhatsapp: '' }

export type Court = {
  id: string
  name: string
  /** Onde fica ("Vista panorâmica", "Lateral do muro"). */
  description: string
  /** Preço da hora em centavos. */
  price: number
  order: number
  active: boolean
  /** Foto de capa. */
  photoPath: string | null
  photoUrl: string | null
  /** Mais fotos, que aparecem dentro da quadra (até 8). */
  photos?: CourtPhoto[]
}
export type CourtPhoto = { path: string; url: string }
export const MAX_PHOTOS = 8
/** Todas as fotos da quadra, com a capa na frente. */
export const allPhotos = (c: Court) => [...(c.photoUrl ? [c.photoUrl] : []), ...(c.photos ?? []).map((p) => p.url)]
export type CourtDay = { date: string; slots: Slots }

/** Comprovante que o cliente mandou pelo app (foto ou PDF). */
export type Receipt = { path: string; name: string; contentType: string; at: Timestamp; code?: string; amount?: number }
/** Pedido esperando a equipe: valor no Pix, crédito descontado, código do pedido, Pix copia e cola e comprovante. */
export type CourtRequest = { amount: number; creditUsed: number; code: string; pix: string | null; at: Timestamp; receipt?: Receipt | null; receiptDue?: Timestamp | null }
type Block = { courtId: string; courtName: string; date: string; hour: number; hours: number; price: number }

export type Booking = Block & {
  id: string
  uid: string
  customerName: string
  customerPhone: string
  startAt: Timestamp
  /** pending = esperando a equipe confirmar; paid = confirmada. */
  status: 'pending' | 'paid' | 'cancelled' | 'refused' | 'expired'
  funds: Funds
  request: CourtRequest | null
  /** Troca para uma quadra mais cara, esperando a equipe confirmar a diferença. */
  change: (Block & CourtRequest) | null
  waiting?: boolean
  paidAt?: Timestamp
  cancelledBy?: 'customer' | 'staff'
  refusedReason?: string
  /** no_receipt = cancelado porque o comprovante não chegou no prazo. */
  expiredReason?: string
  lastChangeRefused?: string | boolean
  refund?: { pix: number; credit: number; pixDone: boolean; notReceived?: boolean }
  /** Todos os comprovantes já enviados para esta reserva. */
  receipts?: Receipt[]
}

export type Refund = { id: string; uid: string; customerName: string; customerPhone: string; bookingId: string; amount: number; kind: 'cancel' | 'claimed'; status: 'pending' | 'done' | 'dismissed'; createdAt: Timestamp | null }

export type Customer = { id: string; name: string; phone: string; credit: number; tester?: boolean; createdAt?: Timestamp }
export type CreditEntry = { id: string; delta: number; reason: 'used' | 'returned' | 'cancelled' | 'change'; bookingId: string; at: Timestamp | null }
export const CREDIT_REASON: Record<CreditEntry['reason'], string> = {
  used: 'Usado em uma reserva',
  returned: 'Devolvido (pedido não confirmado)',
  cancelled: 'Reserva cancelada',
  change: 'Troca para uma quadra mais barata',
}
