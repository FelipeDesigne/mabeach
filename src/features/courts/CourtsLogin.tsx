import { useState, type FormEvent } from 'react'
import { Navigate, useSearchParams } from 'react-router'
import { signInWithEmailAndPassword } from 'firebase/auth'
import { errorMessage } from '../../lib/firebase'
import { Button, Field, Input, Notice } from '../../components/ui'
import { callCourts, cAuth, phoneToEmail } from './client'
import { useCustomer } from './CustomerProvider'
import { normalizePhone } from './rules'
import { maskPhone, whatsappUrl } from './format'

/** Entrar ou criar conta só com nome, WhatsApp e senha (sem e-mail e sem código). */
export function CourtsLogin() {
  const { user, profile, loading, config } = useCustomer()
  const [params] = useSearchParams()
  const back = params.get('voltar') ?? ''
  // Veio de "Meus horários" ou "Conta": já deve ter conta.
  const [mode, setMode] = useState<'new' | 'login'>(/^\/quadras\/(meus|conta|pedido)/.test(back) ? 'login' : 'new')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (!loading && user && profile) return <Navigate to={/^\/quadras(\?|\/|$)/.test(back) ? back : '/quadras'} replace />

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    const full = normalizePhone(phone)
    if (mode === 'new' && name.trim().length < 2) return setError('Digite o seu nome.')
    if (!full) return setError('Confira o WhatsApp: precisa ter o DDD e o 9 na frente.')
    if (mode === 'new' && password.length < 6) return setError('A senha precisa ter pelo menos 6 números ou letras.')
    if (!password) return setError('Digite a senha.')
    setBusy(true)
    try {
      if (mode === 'new') await callCourts({ action: 'signUp', name: name.trim(), phone: full, password })
      await signInWithEmailAndPassword(cAuth, phoneToEmail(full), password)
    } catch (err) {
      const code = (err as { code?: string }).code ?? ''
      setError(
        code === 'auth/too-many-requests'
          ? 'Muitas tentativas. Aguarde alguns minutos e tente de novo.'
          : code === 'auth/network-request-failed'
            ? 'Sem conexão. Confira a internet.'
            : code.startsWith('auth/')
              ? 'WhatsApp ou senha incorretos.'
              : errorMessage(err),
      )
      if (code === 'functions/already-exists') setMode('login')
    } finally {
      setBusy(false)
    }
  }

  const tab = (m: typeof mode, label: string) => (
    <button
      type="button"
      aria-pressed={mode === m}
      onClick={() => {
        setMode(m)
        setError('')
      }}
      className={`min-h-11 rounded-xl text-sm font-semibold transition-colors ${mode === m ? 'bg-navy text-beige' : 'hover:bg-beige-200'}`}
    >
      {label}
    </button>
  )

  return (
    <div className="mx-auto flex max-w-sm flex-col gap-5">
      <div>
        <h1 className="text-2xl font-bold">{mode === 'new' ? 'Crie a sua conta' : 'Entre na sua conta'}</h1>
        <p className="mt-1 text-muted">Com ela você reserva, troca, cancela e vê os seus horários.</p>
      </div>
      <div className="grid grid-cols-2 gap-1 rounded-2xl bg-white p-1 ring-1 ring-line">
        {tab('new', 'Criar conta')}
        {tab('login', 'Já tenho conta')}
      </div>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {mode === 'new' && <Field label="Seu nome">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} />}</Field>}
        <Field label="WhatsApp com DDD">
          {(id) => <Input id={id} value={phone} onChange={(e) => setPhone(maskPhone(e.target.value))} inputMode="tel" autoComplete="username" placeholder="(43) 99999-9999" />}
        </Field>
        <Field label="Senha" hint={mode === 'new' ? 'Pelo menos 6 números ou letras. Fácil de lembrar e difícil de adivinhar.' : undefined}>
          {(id) => (
            <Input id={id} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'new' ? 'new-password' : 'current-password'} maxLength={100} />
          )}
        </Field>
        {error && <Notice tone="danger">{error}</Notice>}
        <Button type="submit" busy={busy} className="min-h-13 text-base">
          {mode === 'new' ? 'Criar conta' : 'Entrar'}
        </Button>
      </form>
      {mode === 'new' ? (
        <p className="text-center text-xs text-muted">Seu nome e WhatsApp são usados só para cuidar das suas reservas.</p>
      ) : (
        <p className="text-center text-sm text-muted">
          Esqueceu a senha?{' '}
          {config.contactWhatsapp ? (
            <a
              href={whatsappUrl(config.contactWhatsapp, 'Oi! Esqueci a minha senha do agendamento das quadras.')}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-navy underline underline-offset-4"
            >
              Peça uma nova no WhatsApp
            </a>
          ) : (
            'Peça uma nova no MA Beach.'
          )}
        </p>
      )}
    </div>
  )
}
