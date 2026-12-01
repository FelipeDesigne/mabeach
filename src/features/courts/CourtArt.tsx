/** Quadra de areia vista de cima: areia, linhas e rede. `selected` acende a quadra escolhida. */
export function CourtArt({ label, photoUrl, selected = true, className = '' }: { label?: string; photoUrl?: string | null; selected?: boolean; className?: string }) {
  return (
    <span
      className={`relative block overflow-hidden rounded-lg bg-sand bg-cover bg-center ${className}`}
      style={photoUrl ? { backgroundImage: `url("${photoUrl}")` } : { backgroundImage: 'url(/img/pisos/areia.webp)', backgroundSize: '160px' }}
      aria-hidden
    >
      {!photoUrl && (
        <svg viewBox="0 0 60 96" preserveAspectRatio="none" className="absolute inset-0 size-full" fill="none" stroke="#081021" vectorEffect="non-scaling-stroke">
          <rect x="9" y="9" width="42" height="78" strokeWidth="2.5" vectorEffect="non-scaling-stroke" strokeOpacity="0.85" />
          <line x1="3" y1="48" x2="57" y2="48" strokeWidth="2" strokeDasharray="3 2" vectorEffect="non-scaling-stroke" strokeOpacity="0.85" />
          <circle cx="3.5" cy="48" r="1.8" fill="#081021" stroke="none" />
          <circle cx="56.5" cy="48" r="1.8" fill="#081021" stroke="none" />
        </svg>
      )}
      {label && (
        <span className="absolute inset-0 flex items-center justify-center">
          <span className="rounded-full bg-navy px-2.5 py-0.5 text-sm font-bold text-beige tabular-nums">{label}</span>
        </span>
      )}
      {!selected && <span className="absolute inset-0 bg-beige/75" />}
    </span>
  )
}

/** Capa da quadra: a foto ou, enquanto não tem, a quadra de areia deitada. */
export function CourtCover({ name, photoUrl, className = '' }: { name: string; photoUrl: string | null; className?: string }) {
  if (photoUrl) return <img src={photoUrl} alt={`Foto da ${name}`} className={`object-cover ${className}`} />
  return (
    <span className={`relative block overflow-hidden bg-sand ${className}`} style={{ backgroundImage: 'url(/img/pisos/areia.webp)', backgroundSize: '260px' }} aria-hidden>
      <svg viewBox="0 0 120 90" className="absolute inset-0 size-full" fill="none" stroke="#081021" strokeOpacity="0.85">
        <rect x="16" y="20" width="88" height="50" strokeWidth="1.4" />
        <line x1="60" y1="14" x2="60" y2="76" strokeWidth="1.2" strokeDasharray="2 1.4" />
        <circle cx="60" cy="13.5" r="1.4" fill="#081021" stroke="none" />
        <circle cx="60" cy="76.5" r="1.4" fill="#081021" stroke="none" />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center">
        <span className="rounded-full bg-navy px-5 py-1 text-2xl font-bold text-beige tabular-nums">{courtMark(name)}</span>
      </span>
    </span>
  )
}

/** "Quadra 2" -> "2"; nomes livres usam a primeira letra. */
export const courtMark = (name: string) => name.match(/\d+/)?.[0] ?? name.trim().charAt(0).toUpperCase()
