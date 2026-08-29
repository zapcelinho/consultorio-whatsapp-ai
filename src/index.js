import "dotenv/config";
import express from "express";
import { parseIncomingMessage, sendText, foiEnviadoPeloBot } from "./whatsapp.js";
import { getAgentReply } from "./claude.js";
import { estaPausada, pausarPorMensagemHumana } from "./pauseStore.js";
import { botPausadoGlobalmente } from "./globalPauseStore.js";
import { appendMessage, getHistory, removeMessage } from "./conversationStore.js";
import { ehSpam } from "./spamStore.js";
import { registrarAlertaMidia, limparAlertaMidia } from "./mediaAlertStore.js";
import { reconciliarConversasComLid } from "./lidMapStore.js";

// Corrige, uma vez no boot, contatos que ficaram duplicados no painel por
// causa do bug do @lid (ver lidMapStore.js).
reconciliarConversasComLid();

const app = express();
app.use(express.json());

// ===== Agrupamento de mensagens =====
// Quando o paciente manda varias mensagens seguidas rapidamente (foi
// escrevendo e dando "enter" a cada frase, em vez de escrever tudo numa
// mensagem so), esperamos alguns segundos de silencio antes de responder,
// juntando tudo numa unica leitura. Sem isso, o bot respondia cada
// pedacinho como se fosse uma pergunta isolada, o que ficava estranho.
//
// Se quiser ajustar quanto tempo de silencio esperar, e so mudar esse
// numero (em milissegundos).
const JANELA_AGRUPAMENTO_MS = 6000;
const buffersDeMensagem = new Map(); // phone -> { textos: string[], timer }

function agendarProcessamento(phone) {
  const buffer = buffersDeMensagem.get(phone);
  if (buffer.timer) clearTimeout(buffer.timer);
  buffer.timer = setTimeout(() => {
    processarMensagensAgrupadas(phone).catch((err) =>
      console.error(`Erro processando mensagens agrupadas de ${phone}:`, err)
    );
  }, JANELA_AGRUPAMENTO_MS);
}

async function processarMensagensAgrupadas(phone) {
  const buffer = buffersDeMensagem.get(phone);
  if (!buffer || buffer.textos.length === 0) return;
  const textos = buffer.textos;
  buffersDeMensagem.delete(phone);

  // Confere de novo se a conversa nao foi pausada NESSE meio tempo (ex: a
  // secretaria respondeu manualmente enquanto esperavamos o agrupamento).
  // Se foi, so registra as mensagens no historico (pro painel mostrar),
  // sem o bot responder.
  if (estaPausada(phone)) {
    textos.forEach((t) => appendMessage(phone, { role: "user", content: t }));
    console.log(`[whatsapp] ${textos.length} mensagem(ns) de ${phone} registradas mas NAO respondidas (pausado)`);
    return;
  }

  const textoCompleto = textos.join("\n");
  console.log(`[whatsapp] processando ${textos.length} mensagem(ns) agrupada(s) de ${phone}: ${textoCompleto}`);
  const reply = await getAgentReply(phone, textoCompleto);

  // Confere a pausa DE NOVO, agora que a resposta ja foi gerada. A chamada
  // ao Claude acima leva alguns segundos - tempo suficiente pra secretaria
  // ter respondido manualmente nesse meio tempo (foi exatamente o que
  // aconteceu num caso real: bot e secretaria responderam quase juntos).
  if (estaPausada(phone)) {
    console.log(`[whatsapp] resposta gerada para ${phone}, mas NAO enviada (pausado durante o processamento)`);
    // getAgentReply ja salvou essa resposta no historico antes de retornar -
    // remove de novo, pra o painel nao mostrar uma mensagem do bot que na
    // verdade nunca foi enviada de fato pro paciente.
    const historico = getHistory(phone);
    const ultima = historico[historico.length - 1];
    if (ultima && ultima.role === "assistant" && ultima.content === reply) {
      removeMessage(phone, ultima.id || String(ultima.at));
    }
    return;
  }

  await sendText(phone, reply);
}

// Endpoint simples pra confirmar que o servidor esta de pe
app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

// Webhook que a Z-API chama a cada mensagem recebida no numero do consultorio.
// Configure essa URL no painel da Z-API como:
//   https://SEU_DOMINIO/webhook/whatsapp?secret=SEU_ZAPI_WEBHOOK_SECRET
app.post("/webhook/whatsapp", async (req, res) => {
  // valida o segredo pra garantir que a chamada e legitima
  if (req.query.secret !== process.env.ZAPI_WEBHOOK_SECRET) {
    return res.status(401).json({ error: "unauthorized" });
  }

  // responde rapido pra Z-API nao reenviar o webhook por timeout,
  // e processa a mensagem de forma assincrona
  res.status(200).json({ received: true });

  try {
    const incoming = parseIncomingMessage(req.body);
    if (!incoming) return;

    const { phone, text, unsupported, fromMe, isEdit } = incoming;

    // Ignora mensagens de GRUPO por completo - o bot so atende conversas
    // individuais com pacientes. Grupos do WhatsApp tem o "phone" terminado
    // em "-group" (confirmado na documentacao da Z-API).
    if (phone.endsWith("-group")) {
      console.log(`[whatsapp] mensagem de grupo (${phone}) IGNORADA - bot so atende conversas individuais`);
      return;
    }

    // DETECCAO AUTOMATICA DE ATENDIMENTO HUMANO: se a mensagem veio do
    // proprio numero conectado (fromMe) mas NAO foi o nosso bot que mandou
    // (nao bate com nenhuma mensagem recente registrada), e porque uma
    // pessoa (ex: a secretaria) digitou manualmente no WhatsApp. Nesse
    // caso, pausamos o atendimento automatico para esse paciente.
    if (fromMe) {
      if (text && !foiEnviadoPeloBot(phone, text)) {
        const duracao = pausarPorMensagemHumana(phone, "mensagem manual detectada");
        limparAlertaMidia(phone); // respondeu manualmente = ja viu, tira o alerta laranja tambem
        // salva no historico local, senao o painel nunca mostra o que foi
        // respondido direto pelo celular (so o que passa pelo bot ou pelo
        // campo de resposta manual do proprio painel ficava registrado).
        appendMessage(phone, { role: "assistant", content: text, human: true });
        console.log(`[whatsapp] mensagem manual detectada de ${phone} - bot pausado por ${duracao}min para esse numero`);
      }
      return; // nunca responde a mensagens fromMe, sejam do bot ou manuais
    }

    // FILTRO DE SEGURANCA: se ALLOWED_TEST_PHONES estiver configurado, so
    // processa mensagens desses numeros. Protege contra o bot responder
    // automaticamente contatos reais enquanto testamos com um numero
    // pessoal conectado.
    const allowedPhones = (process.env.ALLOWED_TEST_PHONES || "")
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);

    if (allowedPhones.length > 0 && !allowedPhones.includes(phone)) {
      console.log(`[whatsapp] mensagem de ${phone} IGNORADA (nao esta em ALLOWED_TEST_PHONES)`);
      return;
    }

    // Numero marcado como spam no painel (propaganda, ou numero pessoal de
    // alguem da equipe) - o bot nunca responde, mas a mensagem ainda fica
    // registrada (aparece na aba Spam do painel, pra voce conseguir ver o
    // que a pessoa mandou se precisar).
    if (ehSpam(phone)) {
      console.log(`[whatsapp] mensagem de ${phone} registrada mas IGNORADA (marcado como spam)`);
      if (text) appendMessage(phone, { role: "user", content: text });
      return;
    }

    // Figurinha, audio, imagem, video ou documento: o bot nao consegue ler
    // nada disso (e um "atendente virtual" de texto). So ignora (nao
    // responde, nao chama o Claude) e registra um alerta laranja no
    // painel, pra secretaria ver que tem uma midia esperando e checar
    // direto no WhatsApp de verdade. Fica registrado no historico (sem
    // resposta do bot) so pra dar contexto pra quem abrir a conversa
    // depois.
    //
    // IMPORTANTE: isso fica ANTES da checagem de "conversa pausada" de
    // proposito - o alerta tem que disparar mesmo se a conversa ja estava
    // pausada (ex: a secretaria estava resolvendo outra coisa manualmente
    // e o paciente mandou uma foto nesse meio tempo). Se ficasse depois,
    // esses casos nunca geravam alerta nenhum - foi exatamente esse bug
    // que aconteceu.
    if (unsupported) {
      console.log(`[whatsapp] mensagem de ${phone}: [${unsupported}, ignorada - alerta laranja registrado]`);
      const rotulo =
        unsupported === "audio" ? "um áudio" :
        unsupported === "imagem" ? "uma foto" :
        unsupported === "video" ? "um vídeo" :
        unsupported === "figurinha" ? "uma figurinha" : "um documento";
      appendMessage(phone, { role: "user", content: `[Paciente enviou ${rotulo}]` });
      registrarAlertaMidia(phone, unsupported);
      return;
    }

    // Se um humano ja assumiu essa conversa (manual ou pelo painel), OU se
    // o bot esta pausado globalmente (botao ao lado de Configuracoes no
    // painel), fica em silencio - mas ainda salva a mensagem no historico,
    // senao o painel fica sem mostrar o que o paciente falou.
    if (estaPausada(phone) || botPausadoGlobalmente()) {
      console.log(`[whatsapp] mensagem de ${phone} registrada mas NAO respondida (bot pausado)`);
      if (text) appendMessage(phone, { role: "user", content: text });
      return;
    }

    console.log(`[whatsapp] mensagem de ${phone} (aguardando ${JANELA_AGRUPAMENTO_MS / 1000}s de silencio): ${text}`);

    // A Z-API sinaliza quando uma mensagem recebida e uma EDICAO de algo
    // que o paciente ja tinha mandado antes (isEdit: true) - isso e comum
    // pra corrigir erro de digitacao, mas as vezes e algo importante tipo
    // um CPF ou telefone errado. Marcamos isso explicitamente no texto que
    // vai pro Claude, em vez de deixar como se fosse uma mensagem nova
    // solta - assim o bot sabe que e uma correcao e nao um dado novo do
    // nada, mesmo se a mensagem original ja tiver sido respondida/usada
    // (ver instrucao correspondente em claude.js).
    const textoParaBuffer = isEdit ? `[Paciente EDITOU a mensagem anterior - valor corrigido] ${text}` : text;

    if (!buffersDeMensagem.has(phone)) {
      buffersDeMensagem.set(phone, { textos: [], timer: null });
    }
    buffersDeMensagem.get(phone).textos.push(textoParaBuffer);
    agendarProcessamento(phone);
  } catch (err) {
    console.error("Erro processando mensagem do WhatsApp:", err);
  }
});

// Webhook que a Z-API chama quando o STATUS de uma mensagem muda (entregue,
// lida, etc - as "risquinhas azuis" do WhatsApp). AINDA EM DIAGNOSTICO: nao
// sabemos o formato exato que a Z-API manda aqui, entao por enquanto so
// logamos o payload inteiro. Depois de ver um exemplo real no log, da pra
// implementar de verdade (ex: marcar a conversa como "lida" no painel
// quando a secretaria ler a mensagem no WhatsApp de verdade, seja pelo
// celular ou por qualquer outro dispositivo conectado na mesma conta).
//
// Configure essa URL no painel da Z-API, campo "Receber status da mensagem"
// (Webhooks -> Ao receber -> Receber status da mensagem):
//   https://SEU_DOMINIO/webhook/whatsapp-status?secret=SEU_ZAPI_WEBHOOK_SECRET
app.post("/webhook/whatsapp-status", (req, res) => {
  if (req.query.secret !== process.env.ZAPI_WEBHOOK_SECRET) {
    return res.status(401).json({ error: "unauthorized" });
  }
  res.status(200).json({ received: true });
  console.log("[status webhook] payload recebido:", JSON.stringify(req.body));
});

// Webhook que a Clinicorp chama quando um evento de agenda acontece
// (ex: agendamento criado, cancelado, confirmado por outro canal).
// Configure essa URL no painel Clinicorp em:
//   Configuracoes > Acesso Externo e Integracoes > Gestao de Webhook
app.post("/webhook/clinicorp", async (req, res) => {
  // TODO: se a Clinicorp oferecer algum jeito de validar a origem da
  // chamada (assinatura, token no header, etc), adicionar a validacao aqui.
  res.status(200).json({ received: true });

  try {
    console.log("[clinicorp webhook] evento recebido:", JSON.stringify(req.body));
    // TODO: quando soubermos o formato exato do payload (depende de qual
    // evento foi selecionado no dropdown "Webhook"), tratar aqui - por
    // exemplo, mandar uma mensagem de confirmacao/lembrete pro paciente
    // via sendText() usando o telefone que vier no payload.
  } catch (err) {
    console.error("Erro processando webhook da Clinicorp:", err);
  }
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Servidor rodando na porta ${port}`);
});
