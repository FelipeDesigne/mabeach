import { useState, type FormEvent } from 'react'
import { Navigate } from 'react-router'
import { EmailAuthProvider, reauthenticateWithCredential, updatePassword } from 'firebase/auth'
import { collection, limit, orderBy, query } from 'firebase/firestore'
import { money } from '../../lib/format'
import { useLiveQuery } from '../../lib/data'
import { Button, Field, Input, Notice, Spinner } from '../../components/ui'
import { cAuth, cDb } from './client'
import { useCustomer } from './CustomerProvider'
import { phoneLabel } from './format'
import { CREDIT_REASON, type CreditEntry } from './types'

/** Conta do cliente: crédito e extrato, troca de senha e sair. */
export function CourtsAccount() {
  const { user, profile, loading, signOut } = useCustomer()
  const credits = useLiveQuery<CreditEntry>(user ? query(collection(cDb, 'customers', user.uid, 'credits'), orderBy('at', 'desc'), limit(30)) : null, [user?.uid])
  if (loading) return <Spinner />
  if (!user || !profile) return <Navigate to="/quadras/entrar?voltar=/quadras/conta" replace />

  return (
    <div className="mx-auto flex max-w-md flex-col gap-5">
      <div>
        <h1 className="text-2xl font-bold">{profile.name}</h1>
        <p className="text-muted">{phoneLabel(profile.phone)}</p>
      </div>
      <section className="rounded-2xl bg-navy p-5 text-beige">
        <h2 className="text-sm">Seu crédito</h2>
        <p className="text-3xl font-bold tabular-nums">{money(profile.credit)}</p>
        <p className="mt-1 text-sm text-beige/75">É usado sozinho na próxima reserva.</p>
      </section>
      {credits.data.length > 0 && (
        <section className="rounded-2xl bg-white p-4 ring-1 ring-line">
          <h2 className="font-bold">Extrato do crédito</h2>
          <ul className="mt-2 divide-y divide-line">
            {credits.data.map((c) => (
              <li key={c.id} className="flex items-baseline justify-between gap-4 py-2.5 text-sm">
                <span>
                  {CREDIT_REASON[c.reason]}
                  <span className="block text-xs text-muted">{c.at?.toDate().toLocaleDateString('pt-BR')}</span>
                </span>
                <span className={`font-semibold whitespace-nowrap tabular-nums ${c.delta > 0 ? 'text-success' : ''}`}>
                  {c.delta > 0 ? '+' : '-'} {money(Math.abs(c.delta))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="rounded-2xl bg-white p-4 ring-1 ring-line">
        <h2 className="mb-4 font-bold">Trocar senha</h2>
        <PasswordForm />
      </section>
      <Button variant="ghost" onClick={signOut}>
        Sair da conta
      </Button>
    </div>
  )
}

function PasswordForm() {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const user = cAuth.currentUser
    if (!user?.email) return
    if (next.length < 6) return setMsg({ tone: 'danger', text: 'A senha nova precisa ter pelo menos 6 números ou letras.' })
    setBusy(true)
    setMsg(null)
    try {
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, current))
      await updatePassword(user, next)
      setCurrent('')
      setNext('')
      setMsg({ tone: 'success', text: 'Senha trocada.' })
    } catch (err) {
      const code = (err as { code?: string }).code
      setMsg({
        tone: 'danger',
        text:
          code === 'auth/invalid-credential' || code === 'auth/wrong-password'
            ? 'A senha atual está errada.'
            : code === 'auth/too-many-requests'
              ? 'Muitas tentativas. Aguarde alguns minutos.'
              : 'Não foi possível trocar a senha. Tente de novo.',
      })
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Field label="Senha atual">
        {(id) => <Input id={id} type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />}
      </Field>
      <Field label="Senha nova" hint="Pelo menos 6 números ou letras.">
        {(id) => <Input id={id} type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" maxLength={100} required />}
      </Field>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <Button type="submit" variant="secondary" busy={busy}>
        Trocar senha
      </Button>
    </form>
  )
}
