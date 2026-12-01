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

export type Booking = {
  id: string
  uid: string
  customerName: string
  customerPhone: string
  courtId: string
  courtName: string
  date: string
  hour: number
  startAt: Timestamp
  price: number
  status: 'pending' | 'paid' | 'cancelled' | 'expired'
  funds: Funds
  paymentId: string | null
  paidAt?: Timestamp
  cancelledBy?: 'customer' | 'staff'
  refund?: { pix: number; credit: number; pixDone: boolean }
  change?: { courtId: string; courtName: string; date: string; hour: number; price: number; creditUsed: number; paymentId: string } | null
}

export type Payment = {
  id: string
  uid: string
  bookingId: string
  kind: 'booking' | 'change'
  amount: number
  provider: 'simulated' | 'mercadopago'
  qrText: string | null
  status: 'pending' | 'paid' | 'expired' | 'cancelled' | 'refunded'
  expiresAt: Timestamp
}

export type Customer = { id: string; name: string; phone: string; credit: number; tester?: boolean; createdAt?: Timestamp }
export type CreditEntry = { id: string; delta: number; reason: 'used' | 'returned' | 'cancelled' | 'change'; bookingId: string; at: Timestamp | null }
export const CREDIT_REASON: Record<CreditEntry['reason'], string> = {
  used: 'Usado em uma reserva',
  returned: 'Devolvido (pagamento não concluído)',
  cancelled: 'Reserva cancelada',
  change: 'Troca para uma quadra mais barata',
}
