import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { onAuthStateChanged, signOut as fbSignOut, type User } from 'firebase/auth'
import { collection, doc, onSnapshot, query, where, type DocumentReference } from 'firebase/firestore'
import { useLiveQuery } from '../../lib/data'
import { cAuth, cDb } from './client'
import { DEFAULT_CONFIG, type Court, type CourtsConfig, type Customer } from './types'

type State = {
  user: User | null
  profile: Customer | null
  loading: boolean
  config: CourtsConfig
  courts: Court[]
  /** Quadras e regras ainda carregando / não deu para carregar. */
  ready: boolean
  failed: boolean
  signOut: () => Promise<void>
}
const Ctx = createContext<State | null>(null)

/** Documento em tempo real (null = não existe ou sem acesso). */
export function useDoc<T>(ref: DocumentReference | null, key: string) {
  const [state, setState] = useState<{ data: T | null; loading: boolean; key: string }>({ data: null, loading: true, key })
  useEffect(() => {
    if (!ref) return
    return onSnapshot(
      ref,
      (snap) => setState({ data: snap.exists() ? ({ id: snap.id, ...snap.data() } as T) : null, loading: false, key }),
      () => setState({ data: null, loading: false, key }),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  // Trocou de documento: nunca mostra os dados do anterior.
  return state.key === key ? state : { data: null, loading: true, key }
}

export function CustomerProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [authReady, setAuthReady] = useState(false)
  useEffect(
    () =>
      onAuthStateChanged(cAuth, (u) => {
        setUser(u)
        setAuthReady(true)
      }),
    [],
  )
  const profile = useDoc<Customer>(user ? doc(cDb, 'customers', user.uid) : null, user?.uid ?? 'none')
  const config = useDoc<CourtsConfig>(doc(cDb, 'settings', 'courts'), 'settings')
  const courts = useLiveQuery<Court>(query(collection(cDb, 'courts'), where('active', '==', true)), [])

  return (
    <Ctx.Provider
      value={{
        user,
        profile: user ? profile.data : null,
        loading: !authReady || (!!user && profile.loading),
        config: { ...DEFAULT_CONFIG, ...config.data },
        courts: [...courts.data].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'pt-BR')),
        ready: !config.loading && !courts.loading,
        failed: courts.error,
        signOut: () => fbSignOut(cAuth),
      }}
    >
      {children}
    </Ctx.Provider>
  )
}

export function useCustomer() {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useCustomer fora do CustomerProvider')
  return ctx
}
