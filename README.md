# Agente de IA no WhatsApp para o consultório

Backend que recebe mensagens de pacientes no WhatsApp, usa o Claude para entender
o pedido e responder, e integra com a Clinicorp para consultar/criar agendamentos.

## Como funciona

```
Paciente (WhatsApp)
      |
      v
   Z-API  --webhook-->  seu servidor (Node/Express)
      |                        |
      | envia resposta         | chama Claude com tool use
      |                        v
      +<---------------  Claude decide: responder texto,
                          ou chamar uma ferramenta
                                |
                                v
                          Clinicorp API
                     (agenda, cadastro de paciente)
```

## Passo a passo pra colocar no ar

### 1. Criar conta na Z-API
1. Crie uma conta em https://www.z-api.io
2. Conecte o número de WhatsApp do consultório (escaneando o QR code, como no WhatsApp Web)
3. Pegue o `Instance ID`, `Token` e `Client-Token` no painel
4. Deixe salvo - vai no `.env`

### 2. Pegar credenciais da Clinicorp
1. Acesse https://sistema.clinicorp.com/api-docs/#/ e leia os endpoints disponíveis
   (o arquivo `src/clinicorp.js` tem um esqueleto, mas os nomes exatos dos
   endpoints e campos precisam ser conferidos - marquei com `TODO` onde
   você vai precisar ajustar)
2. Entre em contato com o suporte da Clinicorp pra liberar acesso de API pra
   sua clínica (normalmente isso não vem habilitado por padrão)

### 3. Configurar o projeto
```bash
cp .env.example .env
# edite o .env com suas chaves reais
npm install
npm run dev
```

### 4. Expor seu servidor local pra internet (pra testar)
Enquanto você não tem um servidor em produção, use algo como o `ngrok`:
```bash
ngrok http 3000
```
Isso te dá uma URL pública tipo `https://abc123.ngrok.app`.

### 5. Configurar o webhook na Z-API
No painel da Z-API, configure a URL de webhook "ao receber mensagem" para:
```
https://SEU_DOMINIO/webhook/whatsapp?secret=SEU_ZAPI_WEBHOOK_SECRET
```
(o `secret` é o mesmo valor que você colocou em `ZAPI_WEBHOOK_SECRET` no `.env`)

### 6. Editar o prompt do agente
Em `src/claude.js`, edite o `SYSTEM_PROMPT` com as informações reais do
consultório (endereço, horário, formas de pagamento) e ajuste o tom de
resposta como preferir.

### 7. Testar
Manda uma mensagem pro número do WhatsApp do consultório e acompanha o log
do servidor.

## Próximos passos importantes antes de usar com pacientes de verdade

- **Confirmar os endpoints da Clinicorp**: o arquivo `clinicorp.js` tem
  placeholders - precisa validar contra o Swagger real.
- **LGPD**: hoje o histórico de conversa fica em memória (`conversationStore.js`).
  Pra produção, trocar por um banco de verdade, com política de retenção de
  dados e criptografia. Também vale ter uma mensagem inicial avisando que é
  um assistente automático e como falar com um humano.
- **Fallback para humano**: definir um gatilho (ex: paciente pede "quero
  falar com alguém" ou o bot não consegue resolver) para encaminhar a
  conversa para a recepção.
- **Hospedagem**: colocar esse servidor rodando em algo como Railway, Render,
  Fly.io ou um VPS, com HTTPS e domínio fixo (ngrok é só pra teste).
- **Testes de carga de horários concorrentes**: dois pacientes tentando
  marcar o mesmo horário ao mesmo tempo - a Clinicorp provavelmente já trata
  isso, mas vale confirmar o comportamento de erro.
