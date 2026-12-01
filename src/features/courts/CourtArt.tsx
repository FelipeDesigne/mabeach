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

/** "Quadra 2" -> "2"; nomes livres usam a primeira letra. */
export const courtMark = (name: string) => name.match(/\d+/)?.[0] ?? name.trim().charAt(0).toUpperCase()
