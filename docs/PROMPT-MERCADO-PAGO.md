# Prompt: trocar o pagamento simulado das quadras pelo Mercado Pago

Copie tudo abaixo da linha e cole numa sessão do Claude Code aberta na pasta do projeto, quando a conta estiver pronta.

Antes de colar, tenha decidido e em mãos:

1. Marco aprovou a taxa (na consulta de 30/11/2026, o Pix do Mercado Pago custava 0,99% por venda; conferir de novo).
2. Conta do Mercado Pago no nome de quem vai receber, verificada e com chave Pix cadastrada.
3. Uma aplicação criada em "Suas integrações" no site de desenvolvedores do Mercado Pago, com o **Access Token** de teste e o de
   produção e a **chave secreta do webhook**. Não cole esses valores no chat: o Claude vai pedir para você gravar direto no cofre.
4. Conferido com o contador como declarar o que entra (conta de pessoa física).

---

Quero trocar o pagamento simulado do agendamento de quadras (`/quadras`) pelo Pix do Mercado Pago, no projeto MA Beach
(Firebase `ma-beach`, Functions v2 Node 22, região southamerica-east1).

## O que já existe (leia antes de mexer)

- `functions/src/courts/provider.ts`: interface `PaymentProvider` (`createPix`, `getStatus`, `cancel`, `refund`) e o provedor
  `simulated`. **A troca acontece só aqui**: criar um provedor novo com as mesmas quatro operações.
- `functions/src/courts/service.ts`: reservas, trocas, cancelamentos, `checkPayment` (consulta o provedor e aplica uma vez só),
  `courtsTick` (a cada minuto: vencidos e devoluções na fila) e `processRefund` (repete até dar certo).
- `functions/src/courts/rules.ts`: regras e contas de dinheiro em centavos.
- `tests/courts/service.test.ts` (`npm run test:courts`), `tests/rules` (`npm run test:rules`), `npm --prefix functions test`.
- `src/features/courts/PayPage.tsx`: mostra o QR a partir de `qrText` (o "copia e cola"). Não deve precisar mudar.

Regras que não podem quebrar: preço só no servidor; nenhum aviso muda reserva sozinho (sempre consultar a API); aplicar uma vez só;
conferir o valor pago; horário só é solto depois de ter certeza de que não foi pago; nada de dados de pagamento no log.

## O que fazer

1. **Confirme na documentação oficial atual** (mercadopago.com.br/developers), porque a API muda: endpoint de criação do Pix, cancelamento,
   consulta, devolução parcial de Pix e prazo para devolver, formato da assinatura do webhook, taxa atual e se a taxa volta na devolução.
   Me avise do custo antes de seguir.
2. **Segredos** no Secret Manager, num segredo só em JSON (para ficar na cota gratuita): `MP_CREDENCIAIS` com `accessToken` e
   `webhookSecret`. Me passe o comando para eu mesmo gravar; nunca imprima nem versione. Ligue o segredo só nas funções que usam:
   `courts`, `courtsAdmin`, `escalateCalls` (que roda o `courtsTick`) e o webhook novo.
3. **`functions/src/courts/mercadopago.ts`** com `PaymentProvider`:
   - `createPix`: `POST /v1/payments` com `payment_method_id: "pix"`, `transaction_amount` em reais (centavos / 100),
     `external_reference: paymentId`, `notification_url` do nosso webhook, `X-Idempotency-Key: paymentId`. `payer.email` é
     obrigatório na API e o nosso cliente não tem e-mail: usar um endereço interno por cliente, sem dado pessoal. `qrText` vem de
     `point_of_interaction.transaction_data.qr_code`.
   - Na documentação de 01/12/2026 o `date_of_expiration` precisa estar **entre 30 minutos e 30 dias**. O horário fica guardado por
     15 minutos: mandar 30 minutos no Mercado Pago e continuar cancelando a cobrança aos 15 (o `checkPayment` já chama `cancel`).
   - `getStatus`: `GET /v1/payments/{id}`. `approved` = pago (usar o valor recebido, em centavos); `pending`/`in_process` = pendente;
     `cancelled`/`rejected` = cancelado. Conferir que `external_reference` bate com a nossa cobrança e que a moeda é BRL. Pagamento
     aprovado e depois devolvido continua contando como pago.
   - `cancel`: `PUT /v1/payments/{id}` com `status: "cancelled"`. Se já foi pago, lançar erro (o código consulta de novo).
   - `refund`: `POST /v1/payments/{id}/refunds` com `amount` (parcial) e `X-Idempotency-Key: refundId`.
   - Tempo limite de 10 s em cada chamada. Erro: lançar sem colocar corpo, token ou dados da pessoa na mensagem.
4. **Escolha do provedor**: `paymentProvider()` usa a variável `COURTS_PAYMENT` (`simulated` ou `mercadopago`); em produção sem variável,
   `simulated`. `providerByName` atende os dois, para cobranças antigas continuarem funcionando. Guardar o nome no pagamento (já é feito).
5. **Webhook** `mercadoPagoWebhook` (`onRequest`, só POST):
   - Validar `x-signature`: HMAC-SHA256 em hexadecimal de `id:<data.id>;request-id:<x-request-id>;ts:<ts>;` com a chave secreta (omitir o
     par que não vier; `data.id` em minúsculas), comparação em tempo constante e tolerância de atraso no `ts`. Assinatura errada: 401.
   - Só agir se existir no nosso banco um pagamento com aquele `providerId` (ou o `external_reference` consultado na API, para o caso de a
     resposta da criação ter se perdido). Então chamar `checkPayment`, que consulta a API e aplica.
   - Responder 200 rápido. Aviso repetido não pode ter efeito. Limite de chamadas e log sem dados pessoais.
6. **Rede de segurança**: se a criação do Pix deu erro mas a cobrança foi criada lá (resposta perdida), `checkPayment` precisa achar por
   `external_reference` e cancelar ou devolver.
7. **Botão "Simular pagamento"**: some sozinho com provedor real (só aparece com `provider === 'simulated'`). Confirmar que a ação
   `simulate` recusa pagamento do Mercado Pago.
8. **Testes** (Mercado Pago simulado, sem rede): criação, pago, vencido, cancelado, valor diferente, aviso repetido, assinatura inválida,
   aviso de pagamento que não é nosso, devolução parcial, devolução repetida com a mesma chave, provedor fora do ar ao criar, ao consultar
   e ao devolver. Rodar todos os testes existentes também.
9. **Teste real** com credenciais de teste e, depois do meu OK, uma reserva real de valor baixo: pagar, conferir a confirmação automática,
   trocar para mais cara (diferença), trocar para mais barata (crédito) e cancelar com devolução no Pix.
10. **Limpar os testes antes de abrir** (com meu OK, mostrando antes o que vai apagar): reservas, cobranças, devoluções e ocupação feitas com
    pagamento simulado, e **zerar o crédito das contas de teste**. Crédito simulado viraria horário de graça com o pagamento real.
    Esvaziar `COURTS_TEST_PHONES` e desligar `tester` dessas contas.
11. **Antes de abrir**: `npm audit` limpo, App Check conferido, conferir no painel "Regras" se o agendamento está fechado, publicar com meu
    OK, abrir. Depois revisar a lista de segurança do meu CLAUDE.md e dizer o que foi atendido e o que ficou de fora.

Não publique, não grave em produção e não faça cobrança real sem o meu OK.

Documentação consultada em 01/12/2026:
- Pix: https://www.mercadopago.com.br/developers/en/docs/checkout-api-payments/integration-configuration/integrate-pix
- Webhooks: https://www.mercadopago.com.br/developers/en/docs/your-integrations/notifications/webhooks
