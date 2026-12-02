# Prompt: confirmação automática do Pix das quadras (Mercado Pago)

Hoje o pagamento das quadras é **manual**: o pedido trava os horários, mostra um Pix "copia e cola" com valor e código,
e a equipe confere no banco e aceita ou recusa no painel (`/admin/quadras`, aba Pedidos). As devoluções também são
feitas à mão e marcadas no painel. Este prompt é para quando quiserem que o sistema confirme o Pix sozinho.

Antes de colar, tenha decidido e em mãos:

1. Marco aprovou a taxa (na consulta de 30/11/2026, o Pix do Mercado Pago custava 0,99% por venda; conferir de novo).
2. Conta do Mercado Pago no nome de quem recebe, verificada e com chave Pix cadastrada.
3. Uma aplicação criada em "Suas integrações" no site de desenvolvedores do Mercado Pago, com o **Access Token** de teste e o de
   produção e a **chave secreta do webhook**. Não cole esses valores no chat: o Claude vai pedir para você gravar direto no cofre.
4. Conferido com o contador como declarar o que entra (conta de pessoa física).

---

Quero que o Pix das quadras (`/quadras`) seja confirmado sozinho pelo Mercado Pago, no projeto MA Beach
(Firebase `ma-beach`, Functions v2 Node 22, região southamerica-east1), sem perder o modo manual.

## Como está hoje (leia antes de mexer)

- `functions/src/courts/service.ts`: `book` cria o pedido (`status: 'pending'`, `request` com `amount`, `code` e `pix`, `waiting: true`)
  e trava os horários (`courtDays`, `s: 'h'`). `approve` confirma (o que a equipe faz no painel), `refuse` recusa, `change` troca
  (mais cara cria `change` esperando a diferença), `cancel`/`cancelChange` cancelam, `settleRefund` marca devolução feita.
  `courtsTick` (a cada minuto) solta pedidos cujo horário já passou.
- `functions/src/courts/pix.ts`: monta o "copia e cola" estático com a chave de `settings/courtsPix`.
- `refunds/{id}`: devoluções que a equipe faz no banco (`status: 'pending'` até marcar).
- Testes: `npm run test:courts` (emulador), `npm run test:rules`, `npm --prefix functions test`. O painel e as telas do cliente
  já mostram tudo ao vivo a partir de `bookings`; não devem precisar mudar muito.

Regras que não podem quebrar: preço só no servidor; nenhum aviso muda reserva sozinho (sempre consultar a API); aplicar uma vez só;
conferir o valor pago; nada de dados de pagamento no log; a equipe continua podendo aceitar e recusar à mão.

## O que fazer

1. **Confirme na documentação oficial atual** (mercadopago.com.br/developers), porque a API muda: criação do Pix, consulta,
   cancelamento, devolução parcial e prazo, formato da assinatura do webhook, taxa atual e se a taxa volta na devolução.
   Me avise do custo antes de seguir.
2. **Segredos** no Secret Manager, num segredo só em JSON (para ficar na cota gratuita): `MP_CREDENCIAIS` com `accessToken` e
   `webhookSecret`. Me passe o comando para eu mesmo gravar; nunca imprima nem versione.
3. **Cobrança**: no `book` e no `change` (diferença), quando o modo automático estiver ligado, criar o Pix no Mercado Pago
   (`POST /v1/payments`, `payment_method_id: "pix"`, valor em reais, `external_reference` = id da reserva + código,
   `X-Idempotency-Key` = código) e guardar o "copia e cola" de `point_of_interaction.transaction_data.qr_code` no lugar do estático.
   Em 01/12/2026 o `date_of_expiration` precisava ficar entre 30 minutos e 30 dias. `payer.email` é obrigatório e o cliente não tem
   e-mail: usar um endereço interno por cliente, sem dado pessoal.
4. **Webhook** `mercadoPagoWebhook` (`onRequest`, só POST): validar `x-signature` (HMAC-SHA256 de `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`,
   omitindo o par que faltar, `data.id` em minúsculas, comparação em tempo constante, tolerância no `ts`). Só agir se o pagamento for
   de uma reserva nossa. Consultar `GET /v1/payments/{id}`: `approved` com o valor certo e moeda BRL chama `approve` (que já é seguro
   contra repetição). Valor diferente ou pedido já recusado/cancelado: criar devolução. Responder 200 rápido.
5. **Rotina**: no `courtsTick`, consultar pedidos com Pix automático ainda esperando (o aviso pode se perder).
6. **Devoluções**: com o modo automático, `refunds` da cobrança automática passam a ser feitas pela API
   (`POST /v1/payments/{id}/refunds` com `amount` e `X-Idempotency-Key` = id da devolução), repetindo até dar certo; as do Pix manual
   continuam na lista da equipe.
7. **Painel**: chave em Regras para escolher "Confirmação: manual / automática (Mercado Pago)". No automático, os pedidos somem
   sozinhos da aba Pedidos quando pagos; a equipe ainda pode aceitar ou recusar à mão.
8. **Testes** (Mercado Pago simulado, sem rede): pago, valor diferente, aviso repetido, assinatura inválida, aviso de pagamento que não
   é nosso, pedido recusado antes de pagar, devolução parcial e repetida, provedor fora do ar. Rodar os testes existentes também.
9. **Teste real** com credenciais de teste e, depois do meu OK, uma reserva real de valor baixo.
10. **Antes de divulgar** (com meu OK, mostrando antes o que vai apagar): apagar pedidos e reservas de teste, zerar créditos de teste,
    tirar o `noindex` de `/quadras` no `firebase.json`. `npm audit` limpo, App Check conferido, publicar com meu OK.
    Depois revisar a lista de segurança do meu CLAUDE.md e dizer o que foi atendido e o que ficou de fora.

Não publique, não grave em produção e não faça cobrança real sem o meu OK.

Documentação consultada em 01/12/2026:
- Pix: https://www.mercadopago.com.br/developers/en/docs/checkout-api-payments/integration-configuration/integrate-pix
- Webhooks: https://www.mercadopago.com.br/developers/en/docs/your-integrations/notifications/webhooks
