import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { collection, deleteDoc, doc, limit, orderBy, query, serverTimestamp, setDoc, where } from 'firebase/firestore'
import { ChevronLeft, ChevronRight, ImagePlus, KeyRound, Lock, MessageCircle, Pencil, Plus, Star, Trash2, X } from 'lucide-react'
import { callFn, db, errorMessage, getStorageLazy } from '../../lib/firebase'
import { col, useLiveDoc, useLiveQuery, useNow } from '../../lib/data'
import { compressImage } from '../../lib/image'
import { money, moneyInput, parseMoney } from '../../lib/format'
import { Badge, Button, Field, Input, Modal, Notice, Select, Spinner, Switch } from '../../components/ui'
import { useDialogs } from '../../components/dialogs'
import { useAuth } from '../auth/AuthProvider'
import { PageTitle } from './AdminLayout'
import { CourtArt, courtMark } from '../courts/CourtArt'
import { addDays, dateOf, normalizePhone, refundPlan, slotKey, slotStart } from '../courts/rules'
import { hourRange, longDate, maskPhone, phoneLabel, whatsappUrl } from '../courts/format'
import { DEFAULT_CONFIG, MAX_PHOTOS, type Booking, type Court, type CourtDay, type CourtPhoto, type CourtsConfig, type Customer } from '../courts/types'

const admin = <R,>(data: { action: string } & Record<string, unknown>) => callFn<typeof data, R>('courtsAdmin', data)
const TABS = [
  { id: 'agenda', label: 'Agenda' },
  { id: 'quadras', label: 'Quadras e preços' },
  { id: 'clientes', label: 'Clientes' },
  { id: 'regras', label: 'Regras' },
]

export function CourtsAdmin() {
  const [params, setParams] = useSearchParams()
  const tab = TABS.find((t) => t.id === params.get('aba'))?.id ?? 'agenda'
  const list = useLiveQuery<Court>(col('courts'), [])
  const config = useLiveDoc<CourtsConfig>('settings/courts', DEFAULT_CONFIG)
  const courts = useMemo(() => [...list.data].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'pt-BR')), [list.data])

  return (
    <>
      <PageTitle title="Quadras" />
      <div className="mb-6 flex gap-2 overflow-x-auto [scrollbar-width:none]">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={tab === t.id}
            onClick={() => setParams({ aba: t.id }, { replace: true })}
            className={`min-h-11 shrink-0 rounded-full px-4 text-sm font-semibold ${tab === t.id ? 'bg-navy text-beige' : 'bg-white ring-1 ring-line ring-inset hover:bg-beige-200'}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {list.loading || config.loading ? (
        <Spinner />
      ) : list.error ? (
        <Notice tone="danger">Não foi possível carregar as quadras.</Notice>
      ) : tab === 'agenda' ? (
        <Agenda courts={courts} config={config.data} onGoCourts={() => setParams({ aba: 'quadras' })} />
      ) : tab === 'quadras' ? (
        <CourtList courts={courts} />
      ) : tab === 'clientes' ? (
        <Customers />
      ) : (
        <Rules config={config.data} />
      )}
    </>
  )
}

// ---------- Agenda ----------

type Refund = { id: string; amount: number; customerName?: string; status: string }
type Block = { id: string; date: string; courtId: string; hour: number; note: string }

function Agenda({ courts, config, onGoCourts }: { courts: Court[]; config: CourtsConfig; onGoCourts: () => void }) {
  const now = useNow(30000)
  const today = dateOf(now)
  const [date, setDate] = useState(today)
  const [open, setOpen] = useState<Booking | null>(null)
  const [blocking, setBlocking] = useState<Set<string> | null>(null)
  const [askNote, setAskNote] = useState(false)
  const { ask, notify } = useDialogs()
  const day = useLiveDoc<CourtDay>(`courtDays/${date}`, { date, slots: {} })
  const bookings = useLiveQuery<Booking>(query(collection(db, 'bookings'), where('date', '==', date)), [date])
  const blocks = useLiveQuery<Block>(query(collection(db, 'courtBlocks'), where('date', '==', date)), [date])
  const refunds = useLiveQuery<Refund>(query(collection(db, 'refunds'), where('status', '==', 'failed')), [])

  const active = courts.filter((c) => c.active)
  if (!active.length) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-muted">Cadastre as quadras para a agenda aparecer aqui.</p>
        <Button onClick={onGoCourts}>Cadastrar quadras</Button>
      </div>
    )
  }
  const hours = Array.from({ length: config.lastHour - config.firstHour + 1 }, (_, i) => config.firstHour + i)
  // A ocupação do dia anterior não aparece enquanto a nova carrega.
  const slots = day.data.date === date ? day.data.slots : {}
  const ofDay = bookings.data.filter((b) => b.date === date)
  const paid = ofDay.filter((b) => b.status === 'paid')
  const go = (d: string) => {
    setDate(d)
    setBlocking(null)
  }

  async function unblock(courtId: string, hour: number, name: string, note: string) {
    const ok = await ask({ title: 'Liberar o horário?', message: `${name}, ${hourRange(hour)}${note ? ` (${note})` : ''}. Os clientes vão poder reservar.`, confirmLabel: 'Liberar' })
    if (!ok) return
    try {
      await admin({ action: 'unblock', date, slots: [{ courtId, hour }] })
    } catch (err) {
      await notify({ title: 'Não deu para liberar', message: errorMessage(err) })
    }
  }
  const toggle = (key: string) =>
    setBlocking((s) => {
      const next = new Set(s)
      if (!next.delete(key)) next.add(key)
      return next
    })

  const cell = 'flex h-11 w-full flex-col items-center justify-center rounded-xl px-1 text-xs leading-tight'
  return (
    <div className="flex flex-col gap-5">
      {refunds.data.map((r) => (
        <FailedRefund key={r.id} r={r} />
      ))}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          <Button variant="ghost" onClick={() => go(addDays(date, -1))} aria-label="Dia anterior" className="px-3">
            <ChevronLeft className="size-5" />
          </Button>
          <Input type="date" value={date} onChange={(e) => e.target.value && go(e.target.value)} aria-label="Dia" className="w-40!" />
          <Button variant="ghost" onClick={() => go(addDays(date, 1))} aria-label="Próximo dia" className="px-3">
            <ChevronRight className="size-5" />
          </Button>
          {date !== today && (
            <Button variant="ghost" onClick={() => go(today)}>
              Hoje
            </Button>
          )}
        </div>
        {blocking ? (
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setBlocking(null)}>
              Cancelar
            </Button>
            <Button disabled={!blocking.size} onClick={() => setAskNote(true)}>
              Bloquear {blocking.size || ''}
            </Button>
          </div>
        ) : (
          date >= today && (
            <Button variant="secondary" onClick={() => setBlocking(new Set())}>
              <Lock className="size-4" aria-hidden /> Bloquear horários
            </Button>
          )
        )}
      </div>
      <div>
        <h2 className="text-lg font-bold first-letter:uppercase">{longDate(date)}</h2>
        <p className="text-sm text-muted">
          {blocking
            ? 'Toque nos horários livres que quer bloquear (manutenção, evento, aula).'
            : `${paid.length} ${paid.length === 1 ? 'horário reservado' : 'horários reservados'}, ${money(paid.reduce((a, b) => a + b.price, 0))}`}
        </p>
      </div>

      <div className="-mx-4 overflow-x-auto px-4 lg:mx-0 lg:overflow-visible lg:px-0">
        <table className="w-full table-fixed border-separate border-spacing-1.5" style={{ minWidth: 50 + active.length * 90 }}>
          <colgroup>
            <col style={{ width: 42 }} />
            {active.map((c) => (
              <col key={c.id} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <td />
              {active.map((c) => (
                <th key={c.id} scope="col" className="sticky top-0 z-10 bg-beige pb-1 text-sm font-bold">
                  {c.name}
                  <span className="block text-xs font-normal text-muted">{c.description}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {hours.map((h) => (
              <tr key={h}>
                <th scope="row" className="text-left text-sm font-semibold tabular-nums">
                  {h}h
                </th>
                {active.map((c) => {
                  const key = slotKey(c.id, h)
                  const slot = slots[key]
                  const past = slotStart(date, h) + 3600000 <= now
                  const b = ofDay.find((x) => x.courtId === c.id && x.hour === h && (x.status === 'paid' || x.status === 'pending'))
                  if (b) {
                    return (
                      <td key={c.id}>
                        <button
                          type="button"
                          disabled={!!blocking}
                          onClick={() => setOpen(b)}
                          className={`${cell} font-semibold disabled:opacity-40 ${b.status === 'paid' ? 'bg-navy text-beige' : 'bg-sun'}`}
                        >
                          <span className="w-full truncate text-center">{b.customerName.split(' ')[0]}</span>
                          <span className="font-normal">{b.status === 'paid' ? 'Pago' : 'Pagando'}</span>
                        </button>
                      </td>
                    )
                  }
                  if (slot?.s === 'x') {
                    const note = blocks.data.find((x) => x.courtId === c.id && x.hour === h)?.note ?? ''
                    return (
                      <td key={c.id}>
                        <button type="button" disabled={!!blocking} onClick={() => unblock(c.id, h, c.name, note)} className={`${cell} bg-line text-navy disabled:opacity-40`}>
                          <Lock className="size-3.5" aria-label="Bloqueado" />
                          {note && <span className="w-full truncate text-center">{note}</span>}
                        </button>
                      </td>
                    )
                  }
                  if (slot) return <td key={c.id}><span className={`${cell} bg-sun`}>Trocando</span></td>
                  if (blocking && !past) {
                    const on = blocking.has(key)
                    return (
                      <td key={c.id}>
                        <button
                          type="button"
                          aria-pressed={on}
                          onClick={() => toggle(key)}
                          className={`${cell} ring-inset ${on ? 'bg-danger/10 font-semibold text-danger ring-2 ring-danger' : 'bg-white ring-1 ring-line hover:bg-beige-200'}`}
                        >
                          {on ? 'Bloquear' : 'Livre'}
                        </button>
                      </td>
                    )
                  }
                  return (
                    <td key={c.id}>
                      <span className={`${cell} text-muted ${past ? '' : 'bg-white ring-1 ring-line ring-inset'}`}>{past ? '' : 'Livre'}</span>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open && <BookingModal b={open} onClose={() => setOpen(null)} />}
      {askNote && blocking && (
        <BlockModal
          date={date}
          slots={[...blocking].map((k) => ({ courtId: k.slice(0, -3), hour: Number(k.slice(-2)) }))}
          onClose={(done) => {
            setAskNote(false)
            if (done) setBlocking(null)
          }}
        />
      )}
    </div>
  )
}

function FailedRefund({ r }: { r: Refund }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function retry() {
    setBusy(true)
    setError('')
    try {
      const out = await admin<{ status: string }>({ action: 'retryRefund', refundId: r.id })
      if (out.status !== 'done') setError('Ainda não deu certo. Tente mais tarde.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Notice tone="danger">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span>
          A devolução de {money(r.amount)} {r.customerName ? `para ${r.customerName} ` : ''}não foi concluída. {error}
        </span>
        <Button variant="danger" onClick={retry} busy={busy}>
          Tentar de novo
        </Button>
      </div>
    </Notice>
  )
}

function BlockModal({ date, slots, onClose }: { date: string; slots: { courtId: string; hour: number }[]; onClose: (done: boolean) => void }) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { notify } = useDialogs()
  async function save(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const out = await admin<{ skipped: number }>({ action: 'block', date, slots, note: note.trim() })
      onClose(true)
      if (out.skipped) await notify({ title: 'Alguns horários não foram bloqueados', message: 'Eles acabaram de ser reservados por clientes.' })
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }
  return (
    <Modal open onClose={() => onClose(false)} title={`Bloquear ${slots.length} ${slots.length === 1 ? 'horário' : 'horários'}`}>
      <form onSubmit={save} className="flex flex-col gap-4">
        <Field label="Motivo" hint="Opcional. Só a equipe vê.">
          {(id) => <Input id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={80} placeholder="Manutenção, torneio, aula..." />}
        </Field>
        {error && <Notice tone="danger">{error}</Notice>}
        <Button type="submit" busy={busy}>
          Bloquear
        </Button>
      </form>
    </Modal>
  )
}

function BookingModal({ b, onClose }: { b: Booking; onClose: () => void }) {
  const [method, setMethod] = useState<'' | 'pix' | 'credit'>('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const plan = refundPlan(b.funds, 'pix')
  const pix = plan.pix.reduce((a, p) => a + p.amount, 0)

  async function cancel() {
    if (!method) return
    setBusy(true)
    setError('')
    try {
      await admin({ action: 'cancel', bookingId: b.id, refund: method })
      onClose()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }
  return (
    <Modal open onClose={onClose} title={b.customerName}>
      <div className="flex flex-col gap-4">
        <div>
          <p className="font-bold">
            {b.courtName} <Badge tone={b.status === 'paid' ? 'success' : 'warning'}>{b.status === 'paid' ? 'Pago' : 'Esperando o Pix'}</Badge>
          </p>
          <p className="first-letter:uppercase">
            {longDate(b.date)}, {hourRange(b.hour)}
          </p>
          <p className="mt-1 text-sm text-muted">
            {money(b.price)}
            {b.funds.credit > 0 && ` (${money(b.funds.credit)} com crédito)`}
          </p>
        </div>
        <a
          href={whatsappUrl(b.customerPhone)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white px-4 text-sm font-semibold ring-1 ring-line hover:bg-beige-200"
        >
          <MessageCircle className="size-4" aria-hidden /> {phoneLabel(b.customerPhone)}
        </a>
        {b.status === 'paid' && (
          <div className="flex flex-col gap-3 border-t border-line pt-4">
            <Field label="Cancelar esta reserva" hint="Use em caso de chuva ou manutenção. O horário volta a ficar livre.">
              {(id) => (
                <Select id={id} value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
                  <option value="">Não cancelar</option>
                  {pix > 0 && (
                    <option value="pix">
                      Devolver {money(pix)} por Pix{plan.credit > 0 ? ` e ${money(plan.credit)} em crédito` : ''}
                    </option>
                  )}
                  <option value="credit">Deixar {money(b.price)} de crédito</option>
                </Select>
              )}
            </Field>
            {error && <Notice tone="danger">{error}</Notice>}
            {method && (
              <Button variant="solidDanger" onClick={cancel} busy={busy}>
                Cancelar a reserva
              </Button>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}

// ---------- Quadras e preços ----------

function CourtList({ courts }: { courts: Court[] }) {
  const { user } = useAuth()
  const { ask, notify } = useDialogs()
  const [editing, setEditing] = useState<Court | 'new' | null>(null)
  const nextOrder = courts.reduce((m, c) => Math.max(m, c.order), 0) + 10

  async function remove(c: Court) {
    const ok = await ask({ title: `Apagar ${c.name}?`, message: 'Quem já reservou continua com o horário. Para só esconder dos clientes, edite e desligue "Aparece para reservar".', confirmLabel: 'Apagar', tone: 'danger' })
    if (!ok) return
    try {
      await deleteDoc(doc(db, 'courts', c.id))
    } catch (err) {
      await notify({ title: 'Não deu para apagar', message: errorMessage(err) })
    }
  }
  return (
    <div className="flex flex-col gap-4">
      <Button onClick={() => setEditing('new')} className="self-start">
        <Plus className="size-4" aria-hidden /> Nova quadra
      </Button>
      <ul className="grid gap-3 sm:grid-cols-2">
        {courts.map((c) => (
          <li key={c.id} className={`flex gap-4 rounded-2xl bg-white p-4 ring-1 ring-line ${c.active ? '' : 'opacity-60'}`}>
            <CourtArt label={c.photoUrl ? undefined : courtMark(c.name)} photoUrl={c.photoUrl} className="h-24 w-16 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="font-bold">{c.name}</p>
              <p className="text-sm text-muted">{c.description}</p>
              <p className="mt-1 font-semibold tabular-nums">{money(c.price)} por hora</p>
              {!c.active && <Badge>Escondida</Badge>}
            </div>
            <div className="flex flex-col">
              <Button variant="ghost" onClick={() => setEditing(c)} aria-label={`Editar ${c.name}`} className="px-3">
                <Pencil className="size-4" />
              </Button>
              <Button variant="ghost" onClick={() => remove(c)} aria-label={`Apagar ${c.name}`} className="px-3 text-danger">
                <Trash2 className="size-4" />
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {editing && <CourtModal court={editing === 'new' ? null : editing} nextOrder={nextOrder} uid={user!.uid} onClose={() => setEditing(null)} />}
    </div>
  )
}

/** Foto na tela de edição: já salva (path) ou escolhida agora (file). A primeira da lista é a capa. */
type EditPhoto = { key: string; preview: string; saved?: CourtPhoto; file?: File }

function CourtModal({ court, nextOrder, uid, onClose }: { court: Court | null; nextOrder: number; uid: string; onClose: () => void }) {
  const [name, setName] = useState(court?.name ?? '')
  const [description, setDescription] = useState(court?.description ?? '')
  const [price, setPrice] = useState(court ? moneyInput(court.price) : '')
  const [active, setActive] = useState(court?.active ?? true)
  const [photos, setPhotos] = useState<EditPhoto[]>(() => savedPhotos(court).map((p) => ({ key: p.path, preview: p.url, saved: p })))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const max = MAX_PHOTOS + 1

  // Libera as prévias da memória ao fechar.
  const previews = useRef<string[]>([])
  useEffect(() => () => previews.current.forEach((u) => URL.revokeObjectURL(u)), [])

  function add(files: FileList | null) {
    setError('')
    const list = [...(files ?? [])]
    if (photos.length + list.length > max) setError(`Cada quadra pode ter até ${max} fotos.`)
    const next = list.slice(0, max - photos.length).map((file) => {
      const preview = URL.createObjectURL(file)
      previews.current.push(preview)
      return { key: preview, preview, file }
    })
    setPhotos((old) => [...old, ...next])
  }
  const makeCover = (key: string) => setPhotos((old) => [...old.filter((p) => p.key === key), ...old.filter((p) => p.key !== key)])

  async function save(e: FormEvent) {
    e.preventDefault()
    setError('')
    const cents = parseMoney(price)
    if (!name.trim()) return setError('Digite o nome da quadra.')
    if (cents === null || cents < 100) return setError('Digite o valor da hora, por exemplo 30,00.')
    setBusy(true)
    try {
      const id = court?.id ?? doc(collection(db, 'courts')).id
      const kept = photos.flatMap((p) => (p.saved ? [p.saved.path] : []))
      const removed = savedPhotos(court).filter((p) => !kept.includes(p.path))
      const storageMod = photos.some((p) => p.file) || removed.length ? await import('firebase/storage') : null
      const storage = storageMod ? await getStorageLazy() : null
      const final: CourtPhoto[] = []
      for (const [i, p] of photos.entries()) {
        if (p.saved) {
          final.push(p.saved)
          continue
        }
        const blob = await compressImage(p.file!)
        const path = `courts/${id}/${Date.now()}-${i}.webp`
        const r = storageMod!.ref(storage!, path)
        await storageMod!.uploadBytes(r, blob, { contentType: 'image/webp', cacheControl: 'public, max-age=31536000' })
        final.push({ path, url: await storageMod!.getDownloadURL(r) })
      }
      const [cover, ...more] = final
      await setDoc(doc(db, 'courts', id), {
        name: name.trim(),
        description: description.trim(),
        price: cents,
        order: court?.order ?? nextOrder,
        active,
        photoPath: cover?.path ?? null,
        photoUrl: cover?.url ?? null,
        photos: more,
        updatedAt: serverTimestamp(),
        updatedBy: uid,
      })
      for (const p of removed) await storageMod!.deleteObject(storageMod!.ref(storage!, p.path)).catch(() => undefined)
      onClose()
    } catch (err) {
      const msg = (err as Error).message
      setError(msg === 'not-image' ? 'Escolha fotos em JPG, PNG ou WebP.' : msg === 'too-big' ? 'Uma das fotos é grande demais.' : 'Não foi possível salvar. Tente de novo.')
      setBusy(false)
    }
  }

  const round = 'absolute flex size-9 items-center justify-center rounded-full bg-white/95 shadow'
  return (
    <Modal open onClose={onClose} title={court ? 'Editar quadra' : 'Nova quadra'} wide>
      <form onSubmit={save} className="flex flex-col gap-4">
        <Field label="Nome">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={30} placeholder="Quadra 1" />}</Field>
        <Field label="Onde fica" hint="Ajuda o cliente a não errar a quadra.">
          {(id) => <Input id={id} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={60} placeholder="Vista panorâmica" />}
        </Field>
        <Field label="Valor da hora (R$)" hint={court ? 'Muda só as próximas reservas. Quem já pagou não é afetado.' : undefined}>
          {(id) => <Input id={id} value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="30,00" />}
        </Field>
        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold">Fotos</p>
          <p className="text-xs text-muted">A primeira é a capa. Toque na estrela para escolher outra capa. Fotos deitadas ficam melhores.</p>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {photos.map((p, i) => (
              <li key={p.key} className="relative overflow-hidden rounded-xl ring-1 ring-line">
                <img src={p.preview} alt="" className="aspect-[4/3] w-full object-cover" />
                {i === 0 ? (
                  <span className="absolute bottom-2 left-2 rounded-full bg-navy px-2.5 py-0.5 text-xs font-semibold text-beige">Capa</span>
                ) : (
                  <button type="button" onClick={() => makeCover(p.key)} className={`${round} bottom-2 left-2`} aria-label="Usar como capa">
                    <Star className="size-4" />
                  </button>
                )}
                <button type="button" onClick={() => setPhotos((old) => old.filter((x) => x.key !== p.key))} className={`${round} top-2 right-2 text-danger`} aria-label="Tirar foto">
                  <X className="size-4" />
                </button>
              </li>
            ))}
            {photos.length < max && (
              <li>
                <label className="flex aspect-[4/3] cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-line text-sm font-semibold hover:bg-beige-200">
                  <ImagePlus className="size-5" aria-hidden /> Adicionar
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    className="sr-only"
                    onChange={(e) => {
                      add(e.target.files)
                      e.target.value = ''
                    }}
                  />
                </label>
              </li>
            )}
          </ul>
        </div>
        <label className="flex items-center justify-between gap-3 rounded-xl bg-white p-3 text-sm ring-1 ring-line">
          <span>
            <span className="font-semibold">Aparece para reservar</span>
            <span className="block text-xs text-muted">Desligado fica escondida dos clientes.</span>
          </span>
          <Switch checked={active} onChange={setActive} label="Aparece para reservar" />
        </label>
        {error && <Notice tone="danger">{error}</Notice>}
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" busy={busy}>
            Salvar
          </Button>
        </div>
      </form>
    </Modal>
  )
}

const savedPhotos = (c: Court | null): CourtPhoto[] => [...(c?.photoPath && c.photoUrl ? [{ path: c.photoPath, url: c.photoUrl }] : []), ...(c?.photos ?? [])]

// ---------- Clientes ----------

function Customers() {
  const [search, setSearch] = useState('')
  const phone = normalizePhone(search)
  const list = useLiveQuery<Customer>(
    phone ? query(collection(db, 'customers'), where('phone', '==', phone)) : query(collection(db, 'customers'), orderBy('createdAt', 'desc'), limit(200)),
    [phone],
  )
  const { ask, notify } = useDialogs()
  const term = search.trim().toLocaleLowerCase('pt-BR')
  const shown = phone || !term ? list.data : list.data.filter((c) => c.name.toLocaleLowerCase('pt-BR').includes(term) || c.phone.includes(term.replace(/\D/g, '') || '#'))

  async function newPassword(c: Customer) {
    const ok = await ask({
      title: `Criar senha nova para ${c.name}?`,
      message: `A senha atual deixa de funcionar. Só faça isso se o pedido veio do WhatsApp ${phoneLabel(c.phone)}.`,
      confirmLabel: 'Criar senha',
    })
    if (!ok) return
    try {
      const { password } = await admin<{ password: string }>({ action: 'resetPassword', uid: c.id })
      await notify({
        title: 'Senha nova',
        message: (
          <>
            <span className="block text-2xl font-bold tracking-widest text-navy tabular-nums">{password}</span>
            <span className="mt-2 block">Envie para {c.name}. Ela aparece só agora.</span>
          </>
        ),
      })
    } catch (err) {
      await notify({ title: 'Não deu para criar a senha', message: errorMessage(err) })
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar por nome ou WhatsApp com DDD" aria-label="Buscar cliente" maxLength={60} />
      {list.loading ? (
        <Spinner />
      ) : !shown.length ? (
        <p className="py-8 text-center text-muted">{term ? 'Nenhum cliente encontrado.' : 'Os clientes aparecem aqui quando criam a conta.'}</p>
      ) : (
        <ul className="divide-y divide-line rounded-2xl bg-white ring-1 ring-line">
          {shown.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 p-4">
              <div className="min-w-0">
                <p className="truncate font-semibold">{c.name}</p>
                <p className="text-sm text-muted">{phoneLabel(c.phone)}</p>
              </div>
              <div className="flex items-center gap-2">
                {c.credit > 0 && <Badge tone="success">Crédito {money(c.credit)}</Badge>}
                <a
                  href={whatsappUrl(c.phone)}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`WhatsApp de ${c.name}`}
                  className="inline-flex size-11 items-center justify-center rounded-xl hover:bg-beige-200"
                >
                  <MessageCircle className="size-4" />
                </a>
                <Button variant="secondary" onClick={() => newPassword(c)}>
                  <KeyRound className="size-4" aria-hidden /> Senha nova
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// ---------- Regras ----------

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

function Rules({ config }: { config: CourtsConfig }) {
  const { user } = useAuth()
  const [c, setC] = useState(config)
  const [whats, setWhats] = useState(maskPhone(config.contactWhatsapp))
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null)
  const patch = (p: Partial<CourtsConfig>) => setC((old) => ({ ...old, ...p }))

  async function save(e: FormEvent) {
    e.preventDefault()
    setMsg(null)
    const contact = whats.trim() ? normalizePhone(whats) : ''
    if (contact === null) return setMsg({ tone: 'danger', text: 'Confira o WhatsApp: precisa ter o DDD e o 9 na frente.' })
    if (c.lastHour < c.firstHour) return setMsg({ tone: 'danger', text: 'O último horário precisa ser depois do primeiro.' })
    setBusy(true)
    try {
      const { open, firstHour, lastHour, windowDays, cancelLimitMin, holdMin, maxPerDay } = c
      await setDoc(doc(db, 'settings', 'courts'), {
        open,
        firstHour,
        lastHour,
        windowDays,
        cancelLimitMin,
        holdMin,
        maxPerDay,
        contactWhatsapp: contact,
        updatedAt: serverTimestamp(),
        updatedBy: user!.uid,
      })
      setMsg({ tone: 'success', text: 'Salvo.' })
    } catch (err) {
      setMsg({ tone: 'danger', text: errorMessage(err) })
    } finally {
      setBusy(false)
    }
  }

  const pick = (label: string, key: 'firstHour' | 'lastHour' | 'windowDays' | 'cancelLimitMin' | 'holdMin' | 'maxPerDay', options: [number, string][], hint?: string) => {
    // Um valor salvo fora da lista continua aparecendo.
    const all = options.some(([v]) => v === c[key]) ? options : [...options, [c[key], String(c[key])] as [number, string]]
    return (
      <Field label={label} hint={hint}>
        {(id) => (
          <Select id={id} value={c[key]} onChange={(e) => patch({ [key]: Number(e.target.value) })}>
            {all.map(([v, text]) => (
              <option key={v} value={v}>
                {text}
              </option>
            ))}
          </Select>
        )}
      </Field>
    )
  }
  return (
    <form onSubmit={save} className="flex max-w-xl flex-col gap-5">
      <label className="flex items-center justify-between gap-3 rounded-2xl bg-white p-4 ring-1 ring-line">
        <span>
          <span className="font-semibold">Agendamento aberto</span>
          <span className="block text-sm text-muted">Desligado, os clientes veem que o agendamento abre em breve.</span>
        </span>
        <Switch checked={c.open} onChange={(open) => patch({ open })} label="Agendamento aberto" />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        {pick('Primeiro horário', 'firstHour', range(0, 23).map((h) => [h, hourRange(h)]))}
        {pick('Último horário', 'lastHour', range(0, 23).map((h) => [h, hourRange(h)]))}
        {pick('Horários por pessoa, por dia', 'maxPerDay', range(1, 4).map((n) => [n, n === 1 ? '1 hora' : `${n} horas`]))}
        {pick('Antecedência para agendar', 'windowDays', [[1, 'Até amanhã'], [3, '3 dias'], [7, '1 semana'], [14, '2 semanas'], [30, '30 dias']])}
        {pick('Cancelar ou trocar até', 'cancelLimitMin', [[0, 'A hora do jogo'], [30, '30 minutos antes'], [60, '1 hora antes'], [120, '2 horas antes'], [360, '6 horas antes'], [720, '12 horas antes'], [1440, '1 dia antes']])}
        {pick('Tempo para pagar o Pix', 'holdMin', [[5, '5 minutos'], [10, '10 minutos'], [15, '15 minutos'], [30, '30 minutos']], 'Depois disso o horário volta a ficar livre.')}
      </div>
      <Field label="WhatsApp para os clientes" hint="Aparece para quem esqueceu a senha.">
        {(id) => <Input id={id} value={whats} onChange={(e) => setWhats(maskPhone(e.target.value))} inputMode="tel" placeholder="(43) 99999-9999" />}
      </Field>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <Button type="submit" busy={busy} className="self-start">
        Salvar
      </Button>
    </form>
  )
}
