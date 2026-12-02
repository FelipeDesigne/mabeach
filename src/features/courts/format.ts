/** "2026-12-03" -> Date ao meio-dia (evita virar o dia por fuso). */
const at = (date: string) => new Date(`${date}T12:00:00-03:00`)
const TZ = 'America/Sao_Paulo'

export const weekdayShort = (date: string) => at(date).toLocaleDateString('pt-BR', { weekday: 'short', timeZone: TZ }).replace('.', '')
export const dayMonth = (date: string) => at(date).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', timeZone: TZ }).replace('.', '').replace(' de ', ' ')
export const longDate = (date: string) => at(date).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ })
export const mediumDate = (date: string) => `${weekdayShort(date)}, ${dayMonth(date)}`
/** "das 19h às 21h" */
export const hourRange = (hour: number, count = 1) => `das ${hour}h às ${hour + count}h`
export const hoursLabel = (count: number) => (count === 1 ? '1 hora' : `${count} horas`)
/** "5543999998888" -> "(43) 99999-8888" */
export const phoneLabel = (phone: string | undefined) => (phone ?? '').replace(/^55(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3')
export const whatsappUrl = (phone: string, text?: string) => `https://wa.me/${phone}${text ? `?text=${encodeURIComponent(text)}` : ''}`

/** Máscara enquanto digita: (43) 99999-8888 */
export function maskPhone(raw: string) {
  let d = raw.replace(/\D/g, '')
  if (d.startsWith('55') && d.length > 11) d = d.slice(2)
  d = d.slice(0, 11)
  if (d.length <= 2) return d
  if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
}
