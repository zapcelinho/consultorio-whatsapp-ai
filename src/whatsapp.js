import axios from "axios";
import { salvarMapeamentoLid, resolverLid } from "./lidMapStore.js";

const {
  ZAPI_INSTANCE_ID,
  ZAPI_TOKEN,
  ZAPI_CLIENT_TOKEN,
} = process.env;

const baseUrl = `https://api.z-api.io/instances/${ZAPI_INSTANCE_ID}/token/${ZAPI_TOKEN}`;

const client = axios.create({
  baseURL: baseUrl,
  headers: {
    "Client-Token": ZAPI_CLIENT_TOKEN,
    "Content-Type": "application/json",
  },
});

import { registrarMensagemDoBot, foiEnviadoPeloBot as _foiEnviadoPeloBot } from "./botEchoStore.js";

// Verifica se um texto recebido como "fromMe" e provavelmente um eco de algo
// que o proprio bot enviou ha pouco tempo (mesmo telefone, mesmo texto).
// Guardado em arquivo compartilhado entre os dois processos - ver
// botEchoStore.js pro motivo.
export function foiEnviadoPeloBot(phone, text) {
  return _foiEnviadoPeloBot(phone, text);
}

// Busca os metadados de um contato (inclusive o nome salvo na agenda do
// celular conectado, se a Z-API expuser isso). Formato confirmado da
// resposta: { name, phone, notify, short, imgUrl, about } - "name" e
// "short" sao o nome salvo na agenda; "notify" e o nome de perfil que a
// PROPRIA pessoa definiu no WhatsApp dela (pode ser diferente).
export async function getContactMetadata(phone) {
  const response = await client.get(`/contacts/${phone}`);
  return response.data;
}

// Lista todos os chats existentes na instancia conectada - usado pra
// importar o historico de conversas que ja existiam no WhatsApp antes do
// sistema comecar a rodar (ou depois de uma perda de dados no servidor).
export async function listChats() {
  const response = await client.get("/chats");
  return response.data;
}

// Lista as mensagens de um chat especifico (numero de telefone).
export async function listChatMessages(phone) {
  const response = await client.get(`/chat-messages/${phone}`);
  return response.data;
}

// Calcula quantos segundos de "Digitando..." mostrar antes de enviar, com
// base no tamanho da mensagem - simula o tempo que uma pessoa de verdade
// levaria pra escrever aquilo, em vez de aparecer pronta instantaneamente.
// A Z-API aceita de 1 a 15s nesse parametro (delayTyping) - acima disso ela
// ignora, entao o calculo ja fica dentro desse limite.
function calcularDelayTyping(message) {
  const CARACTERES_POR_SEGUNDO = 18; // ritmo de digitacao "humano" plausivel
  const segundos = Math.ceil((message || "").length / CARACTERES_POR_SEGUNDO);
  return Math.max(2, Math.min(15, segundos));
}

// Consulta se a instancia Z-API esta de fato conectada a uma conta de
// WhatsApp agora. Se a sessao cair (numero desconectado, precisa escanear
// o QR Code de novo, etc), TODAS as chamadas a API passam a falhar com um
// erro tipo "You need to be connected with whatsapp" - inclusive o envio
// de mensagens, que ate entao so aparecia silenciosamente sem entregar.
// Usado pelo painel pra mostrar um aviso bem visivel quando isso acontece.
export async function getInstanceStatus() {
  const response = await client.get("/status");
  return response.data;
}

// Envia uma mensagem de texto simples para um numero de telefone.
// phone deve estar no formato internacional sem simbolos, ex: 5513999999999
export async function sendText(phone, message) {
  // Registra o texto como "vindo do bot" ANTES de chamar a Z-API, nao
  // depois - o webhook de confirmacao (echo "fromMe") as vezes chega tao
  // rapido que competia com esse registro, quando ele so acontecia DEPOIS
  // do axios.post terminar. Quando o eco vencia essa corrida (chegava
  // antes do registro existir), o sistema nao reconhecia como mensagem do
  // proprio bot e tratava como se a secretaria tivesse digitado manualmente
  // - resultado: a mesma mensagem aparecia duas vezes no painel, uma como
  // "Bot" (a original, salva pelo getAgentReply) e outra como "Você" (o
  // eco mal interpretado). Bug real, confirmado em producao (27/08/2026).
  // Registrando ANTES, o eco sempre encontra o registro pronto, nao importa
  // o quao rapido ele volte.
  registrarMensagemDoBot(phone, message);
  const response = await client.post("/send-text", {
    phone,
    message,
    delayTyping: calcularDelayTyping(message),
  });
  // Blindagem extra: algumas respostas da Z-API voltam com status HTTP 200
  // mesmo quando o envio falhou de verdade (ex: sessao desconectada), com
  // o erro so no corpo (`{ error: "..." }`). Sem checar isso aqui, o envio
  // aparecia como "enviado" no painel mesmo quando nada foi entregue.
  if (response.data && response.data.error) {
    throw new Error(response.data.error);
  }
}

// Extrai os dados relevantes de um payload de webhook da Z-API.
// Retorna null se a mensagem nao tiver telefone valido.
// IMPORTANTE: agora tambem retorna mensagens "fromMe" (em vez de descartar
// direto), para o index.js poder diferenciar eco do bot vs mensagem manual
// da secretaria e decidir se deve pausar o atendimento automatico.
export function parseIncomingMessage(body) {
  if (!body) return null;

  let phone = body.phone;
  if (!phone) return null;

  // Trata o caso do "@lid" (ver lidMapStore.js pra explicacao completa).
  // Resolve o telefone ANTES de qualquer outra coisa, pra tudo daqui pra
  // baixo (agrupamento, historico, pausas, alertas) usar sempre a mesma
  // identidade - independente de qual formato o WhatsApp mandou dessa vez.
  const chatLid = body.chatLid || null;
  const ehLid = (v) => typeof v === "string" && v.endsWith("@lid");

  if (ehLid(phone) && chatLid && !ehLid(chatLid)) {
    // caso raro: "phone" veio como lid, mas "chatLid" trouxe o numero real
    salvarMapeamentoLid(phone, chatLid);
    phone = chatLid;
  } else if (!ehLid(phone) && ehLid(chatLid)) {
    // caso mais comum (confirmado na doc da Z-API): "phone" tem o numero
    // real, "chatLid" tem o @lid correspondente - guarda a relacao pra
    // usar depois, se um dia esse contato aparecer so pelo @lid
    salvarMapeamentoLid(chatLid, phone);
  } else if (ehLid(phone)) {
    // "phone" veio SO como @lid, sem numero real nesse evento - tenta
    // resolver com uma relacao ja aprendida antes. Se nao achar, segue
    // com o @lid mesmo (nao ha como saber o numero real ainda) - melhor
    // que descartar a mensagem, mas nesse caso especifico ainda pode
    // acabar criando uma conversa separada, ate o mapeamento existir.
    phone = resolverLid(phone) || phone;
  }

  const text =
    body.text?.message ??
    body.buttonsResponseMessage?.message ??
    body.listResponseMessage?.message ??
    null;

  if (text) {
    return {
      phone,
      text,
      senderName: body.senderName ?? null,
      unsupported: false,
      fromMe: !!body.fromMe,
      isEdit: !!body.isEdit,
    };
  }

  // Detecta tipos de mensagem que ainda nao processamos (audio, imagem,
  // video, documento, figurinha) para pelo menos avisar o paciente, em vez
  // de ficar em silencio total.
  const tipoNaoSuportado = body.audio
    ? "audio"
    : body.image
    ? "imagem"
    : body.video
    ? "video"
    : body.document
    ? "documento"
    : body.sticker
    ? "figurinha"
    : null;

  if (tipoNaoSuportado) {
    return {
      phone,
      text: null,
      senderName: body.senderName ?? null,
      unsupported: tipoNaoSuportado,
      fromMe: !!body.fromMe,
    };
  }

  return null;
}
