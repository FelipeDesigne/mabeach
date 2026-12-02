import { collection, query, where } from 'firebase/firestore'
import { db } from '../../lib/firebase'
import { useLiveQuery } from '../../lib/data'
import type { Booking, Refund } from '../courts/types'

/** Pedidos esperando a equipe (novos e trocas) + devoluções a fazer. Também alimenta o número no menu. */
export function useCourtsTodo() {
  const waiting = useLiveQuery<Booking>(query(collection(db, 'bookings'), where('waiting', '==', true)), [])
  const refunds = useLiveQuery<Refund>(query(collection(db, 'refunds'), where('status', '==', 'pending')), [])
  return waiting.data.length + refunds.data.length
}
