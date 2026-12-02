import { Link } from 'react-router'
import { Images, LayoutGrid } from 'lucide-react'
import { money } from '../../lib/format'
import { useCustomer } from './CustomerProvider'
import { CourtCover } from './CourtArt'
import { useAgenda } from './useAgenda'
import { isFree, slotKey } from './rules'
import { allPhotos } from './types'

/** Vitrine: cada quadra com a foto de capa, o preço e quantos horários ainda estão livres no dia. */
export function CourtsHome() {
  const { courts, failed } = useCustomer()
  const { today, date, slots, loading, hours } = useAgenda()
  if (failed) return <p className="py-16 text-center text-muted">Não foi possível carregar as quadras. Confira a internet e tente de novo.</p>
  if (!courts.length) return <p className="py-16 text-center text-muted">As quadras ainda estão sendo cadastradas.</p>

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold sm:text-3xl">Escolha a sua quadra</h1>
        <p className="mt-1 text-muted">Veja as fotos, escolha o dia e quantas horas quiser. Pague no Pix e o MA Beach confirma.</p>
      </div>
      <ul className="grid gap-5 sm:grid-cols-2">
        {courts.map((c) => {
          const free = hours.filter((h) => isFree(slots[slotKey(c.id, h)])).length
          const count = allPhotos(c).length
          const when = date === today ? 'hoje' : 'amanhã'
          return (
            <li key={c.id}>
              <Link to={`/quadras/q/${c.id}`} className="group flex h-full flex-col overflow-hidden rounded-3xl bg-white ring-1 ring-line">
                <span className="relative block aspect-[4/3] overflow-hidden">
                  <CourtCover name={c.name} photoUrl={c.photoUrl} className="size-full transition-transform duration-500 group-hover:scale-105 motion-reduce:transition-none" />
                  {count > 1 && (
                    <span className="absolute right-3 bottom-3 inline-flex items-center gap-1.5 rounded-full bg-navy/85 px-3 py-1 text-xs font-semibold text-beige">
                      <Images className="size-3.5" aria-hidden /> {count} fotos
                    </span>
                  )}
                </span>
                <span className="flex flex-1 flex-col gap-4 p-5">
                  <span className="flex items-start justify-between gap-4">
                    <span>
                      <span className="block text-lg font-bold">{c.name}</span>
                      <span className="block text-muted">{c.description}</span>
                    </span>
                    <span className="text-right">
                      <span className="block text-lg font-bold tabular-nums">{money(c.price)}</span>
                      <span className="block text-sm text-muted">por hora</span>
                    </span>
                  </span>
                  <span className="mt-auto flex items-center justify-between gap-4">
                    <span className={`text-sm font-semibold ${free || loading ? 'text-success' : 'text-muted'}`}>
                      {loading ? '' : free ? `${free} ${free === 1 ? 'horário livre' : 'horários livres'} ${when}` : `Sem horários ${when}`}
                    </span>
                    <span className="inline-flex min-h-11 items-center rounded-xl bg-navy px-6 text-sm font-semibold text-beige transition-colors group-hover:bg-navy-soft">Alugar</span>
                  </span>
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
      {courts.length > 1 && (
        <Link to="/quadras/horarios" className="inline-flex min-h-11 items-center justify-center gap-2 self-center rounded-xl bg-white px-5 text-sm font-semibold ring-1 ring-line hover:bg-beige-200">
          <LayoutGrid className="size-4" aria-hidden /> Ver os horários de todas juntas
        </Link>
      )}
    </div>
  )
}
