import { useEffect } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router'
import { CalendarDays, Ticket, UserRound } from 'lucide-react'
import { money } from '../../lib/format'
import { Spinner } from '../../components/ui'
import { CustomerProvider, useCustomer } from './CustomerProvider'

export function CourtsLayout() {
  return (
    <CustomerProvider>
      <Shell />
    </CustomerProvider>
  )
}

const TABS = [
  { to: '/quadras', label: 'Agendar', icon: CalendarDays },
  { to: '/quadras/meus', label: 'Meus horários', icon: Ticket },
  { to: '/quadras/conta', label: 'Conta', icon: UserRound },
]

function Shell() {
  const { user, profile, config, ready } = useCustomer()
  const { pathname } = useLocation()
  useEffect(() => {
    const old = document.title
    document.title = 'Quadras | MA Beach'
    return () => {
      document.title = old
    }
  }, [])
  // Agendar vale também dentro de uma quadra e na tela com todas juntas.
  const onAgenda = pathname === '/quadras' || /^\/quadras\/(q|horarios)(\/|$)/.test(pathname)
  const on = (to: string, active: boolean) => active || (to === '/quadras' && onAgenda)
  const open = config.open || profile?.tester === true
  const closedHere = ready && !open && !/^\/quadras\/(entrar|conta|meus|pedido)/.test(pathname)

  return (
    <div className="min-h-dvh pb-24 sm:pb-10">
      <header className="border-b border-line bg-beige">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3">
          <Link to="/quadras" aria-label="Quadras do MA Beach">
            <img src="/logo.svg" alt="MA Beach" className="h-12 w-auto" width={2782} height={1908} />
          </Link>
          <nav aria-label="Quadras" className="hidden gap-1 sm:flex">
            {TABS.map((t) => (
              <NavLink
                key={t.to}
                to={t.to}
                end
                className={({ isActive }) => `inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-semibold ${on(t.to, isActive) ? 'bg-navy text-beige' : 'hover:bg-beige-200'}`}
              >
                {t.label}
              </NavLink>
            ))}
          </nav>
          {user && profile && profile.credit > 0 && (
            <Link to="/quadras/conta" className="rounded-full bg-sun px-3 py-1 text-xs font-bold sm:hidden">
              Crédito {money(profile.credit)}
            </Link>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6">{!ready ? <Spinner /> : closedHere ? <Closed logged={!!user} /> : <Outlet />}</main>

      <nav aria-label="Quadras" className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-white pb-[env(safe-area-inset-bottom)] sm:hidden">
        <div className="grid grid-cols-3">
          {TABS.map((t) => (
            <NavLink
              key={t.to}
              to={t.to}
              end
              className={({ isActive }) => `flex min-h-16 flex-col items-center justify-center gap-1 text-xs font-semibold ${on(t.to, isActive) ? 'text-navy' : 'text-muted'}`}
            >
              {({ isActive }) => (
                <>
                  <span className={`rounded-full px-4 py-1 ${on(t.to, isActive) ? 'bg-navy text-beige' : ''}`}>
                    <t.icon className="size-5" aria-hidden />
                  </span>
                  {t.label}
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  )
}

function Closed({ logged }: { logged: boolean }) {
  return (
    <div className="flex flex-col items-center gap-4 py-16 text-center">
      <h1 className="text-2xl font-bold">O agendamento das quadras abre em breve</h1>
      <p className="max-w-sm text-muted">Estamos preparando tudo para você reservar o seu horário por aqui.</p>
      {!logged && (
        <Link to="/quadras/entrar" className="text-sm font-semibold underline underline-offset-4">
          Entrar na minha conta
        </Link>
      )}
    </div>
  )
}
