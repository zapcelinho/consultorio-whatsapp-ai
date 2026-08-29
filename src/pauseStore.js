// Controla quais conversas estao "pausadas" (um humano assumiu o
// atendimento), tanto por deteccao automatica quanto por pausa manual pelo
// painel administrativo, ou por sinalizacao do proprio agente.
//
// IMPORTANTE: isso e salvo em ARQUIVO (data/pauses.json), nao em memoria.
// O servidor do WhatsApp (src/index.js) e o painel administrativo
// (admin-server.js) rodam em processos Node separados, cada um com sua
// propria memoria isolada - se isso ficasse so em memoria, o painel nunca
// veria as pausas criadas pelo servidor do WhatsApp (foi exatamente esse
// bug que aconteceu antes de mudar para arquivo).

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { getHistory } from "./conversationStore.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "..", "data", "pauses.json");
const DURACAO_PADRAO_MINUTOS = 30;

// Duas situacoes diferentes de "mensagem humana detectada", cada uma com
// uma duracao de pausa diferente:
// - INTERVENCAO: o bot estava ativamente conduzindo o atendimento (a
//   ultima mensagem da conversa foi uma resposta genuina da IA) e a
//   secretaria interveio no meio. Tende a ser pontual - pausa curta.
// - INICIATIVA: a secretaria chamou o paciente por conta propria (ex: um
//   lembrete) ou esta continuando uma conversa que ELA mesma comecou/esta
//   conduzindo. Da mais espaco - pausa mais longa, cobrindo ate o paciente
//   responder so no dia seguinte.
const DURACAO_INTERVENCAO_MINUTOS = 30;
const DURACAO_INICIATIVA_MINUTOS = 60;

function loadAll() {
  try {
    const raw = fs.readFileSync(DATA_PATH, "utf-8");
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function saveAll(data) {
  fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true });
  fs.writeFileSync(DATA_PATH, JSON.stringify(data, null, 2), "utf-8");
}

// O alerta vermelho tem 3 estados (nao so 2):
// 1. precisaAtencao=true, visto=false -> "nao visualizado" (destaque cheio
//    na lista + favicon vermelho piscando)
// 2. precisaAtencao=true, visto=true  -> "sendo resolvido" (so a bolinha
//    vermelha na lista + favicon vermelho parado, sem piscar)
// 3. precisaAtencao=false             -> resolvido, sem destaque nenhum
export function pausarConversa(phone, minutos = DURACAO_PADRAO_MINUTOS, motivo = "manual", precisaAtencao = false) {
  const data = loadAll();
  data[phone] = { until: Date.now() + minutos * 60 * 1000, motivo, precisaAtencao, visto: false };
  saveAll(data);
}

// Pausa o bot por causa de uma mensagem HUMANA detectada (nao gerada pela
// IA) - decide AUTOMATICAMENTE entre as duas duracoes acima, olhando qual
// foi a ultima mensagem dessa conversa:
// - Se foi uma resposta genuina do bot (role assistant, sem a marca
//   "human"): a secretaria esta intervindo no meio de um atendimento que a
//   IA estava conduzindo -> pausa curta (30min).
// - Caso contrario (ultima mensagem foi do paciente sem resposta do bot
//   ainda, ja era uma mensagem humana anterior, ou nao ha historico):
//   a secretaria esta chamando o paciente por conta propria, ou
//   continuando uma conversa que ela mesma iniciou -> pausa mais longa
//   (60min).
export function pausarPorMensagemHumana(phone, motivo) {
  const historico = getHistory(phone) || [];
  const ultima = historico[historico.length - 1];
  const botEstavaConduzindo = !!ultima && ultima.role === "assistant" && !ultima.human;
  const duracao = botEstavaConduzindo ? DURACAO_INTERVENCAO_MINUTOS : DURACAO_INICIATIVA_MINUTOS;
  pausarConversa(phone, duracao, motivo);
  return duracao;
}

// Usado quando o proprio agente reconhece que nao consegue ajudar e
// precisa que um humano assuma a conversa (ex: paciente pergunta algo que
// o bot nao tem como verificar). Pausa por mais tempo (1h) e marca com
// destaque no painel administrativo.
export function sinalizarAtencaoHumana(phone, motivo) {
  pausarConversa(phone, 60, motivo, true);
}

// Passa do estado 1 pro estado 2 (marca como "visto", SEM resolver) - usado
// quando a secretaria abre a conversa no painel. Nao mexe no tempo de
// pausa do bot, so tira o destaque cheio da lista (fica so com a bolinha).
export function marcarAlertaVisto(phone) {
  const data = loadAll();
  if (data[phone] && data[phone].precisaAtencao && !data[phone].visto) {
    data[phone].visto = true;
    saveAll(data);
  }
}

// Passa pro estado 3 (resolvido de vez) - usado pelo botao "Resolvido" no
// painel, ao lado de "Retomar bot". NAO mexe no tempo de pausa/silencio do
// bot, so tira o alerta visual (a pausa em si so acaba pelo "Retomar bot"
// ou expirando sozinha).
export function resolverAlerta(phone) {
  const data = loadAll();
  if (data[phone]) {
    data[phone].precisaAtencao = false;
    data[phone].visto = false;
    saveAll(data);
  }
}

export function retomarConversa(phone) {
  const data = loadAll();
  delete data[phone];
  saveAll(data);
}

export function estaPausada(phone) {
  const data = loadAll();
  const info = data[phone];
  if (!info) return false;
  if (Date.now() > info.until) {
    delete data[phone]; // pausa expirou sozinha
    saveAll(data);
    return false;
  }
  return true;
}

export function listarPausadas() {
  const data = loadAll();
  const agora = Date.now();
  const ativas = [];
  let mudou = false;
  for (const [phone, info] of Object.entries(data)) {
    if (agora > info.until) {
      delete data[phone];
      mudou = true;
      continue;
    }
    ativas.push({
      phone,
      motivo: info.motivo,
      precisaAtencao: !!info.precisaAtencao,
      visto: !!info.visto,
      until: info.until, // timestamp exato (ms) - pro painel montar um cronometro regressivo de verdade, nao so um "X min" arredondado
      minutosRestantes: Math.round((info.until - agora) / 60000),
    });
  }
  if (mudou) saveAll(data);
  // ordena para as que precisam de atencao aparecerem primeiro (nao vistas
  // primeiro que ja vistas, dentro das que precisam de atencao)
  ativas.sort((a, b) => {
    const prioridade = (x) => (x.precisaAtencao ? (x.visto ? 1 : 2) : 0);
    return prioridade(b) - prioridade(a);
  });
  return ativas;
}
