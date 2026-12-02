/**
 * Pix "copia e cola" (BR Code estático do Banco Central) montado aqui mesmo, sem banco e sem custo.
 * Vai com o valor e o código do pedido; quem recebe confere no extrato e a equipe aceita no painel.
 */
export type PixKeyType = 'phone' | 'email' | 'cpf' | 'cnpj' | 'random'
export type PixSettings = { keyType: PixKeyType; key: string; name: string; city: string }

/** Chave no formato que o Pix espera. Null se não for válida para o tipo. */
export function normalizePixKey(type: PixKeyType, raw: string): string | null {
  const v = raw.trim()
  const digits = v.replace(/\D/g, '')
  switch (type) {
    case 'phone': {
      const d = digits.startsWith('55') && digits.length >= 12 ? digits.slice(2) : digits
      return /^[1-9]{2}9?\d{8}$/.test(d) ? `+55${d}` : null
    }
    case 'cpf':
      return digits.length === 11 ? digits : null
    case 'cnpj':
      return digits.length === 14 ? digits : null
    case 'email':
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 77 ? v.toLowerCase() : null
    case 'random':
      return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v.toLowerCase() : null
  }
}

/** Nome e cidade sem acento e só com caracteres aceitos, no tamanho máximo do padrão. */
const plain = (text: string, max: number) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9 .-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)

const field = (id: string, value: string) => `${id}${String(value.length).padStart(2, '0')}${value}`

/** CRC16-CCITT (polinômio 0x1021, início 0xFFFF), como pede o padrão do Pix. */
export function crc16(text: string) {
  let crc = 0xffff
  for (const byte of Buffer.from(text, 'utf8')) {
    crc ^= byte << 8
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff
  }
  return crc.toString(16).toUpperCase().padStart(4, '0')
}

/** Monta o "copia e cola". `amount` em centavos (0 = sem valor); `txid` até 25 letras e números. */
export function brCode(input: { key: string; name: string; city: string; amount: number; txid?: string }) {
  const txid = (input.txid ?? '').replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***'
  const payload =
    field('00', '01') +
    field('26', field('00', 'br.gov.bcb.pix') + field('01', input.key)) +
    field('52', '0000') +
    field('53', '986') +
    (input.amount > 0 ? field('54', (input.amount / 100).toFixed(2)) : '') +
    field('58', 'BR') +
    field('59', plain(input.name, 25)) +
    field('60', plain(input.city, 15)) +
    field('62', field('05', txid)) +
    '6304'
  return payload + crc16(payload)
}
