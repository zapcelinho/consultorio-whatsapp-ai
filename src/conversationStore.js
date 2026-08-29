// Guarda o historico de conversa de cada paciente, indexado pelo numero de telefone.
//
// IMPORTANTE: salvo em ARQUIVO (data/conversations.json), nao em memoria.
// O servidor do WhatsApp (src/index.js) e o painel administrativo
// (admin-server.js) rodam em processos Node separados, cada um com sua
// propria memoria isolada - se isso ficasse so em memoria, o painel nunca
// veria as conversas que o servidor do WhatsApp processou (mesmo motivo
// pelo qual pauseStore.js tambem usa arquivo em vez de memoria).
//
// ATENCAO (LGPD): para producao com dados de pacientes reais, o
// recomendado e trocar isso por um banco de verdade (ex: Firestore, que
// voce ja usa no Medieval Zap) e:
//  - criptografar dados sensiveis em repouso
//  - definir um tempo de retencao/expiracao das conversas
//  - nunca logar o conteudo das mensagens em texto puro em producao

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { randomUUID } from "crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "..", "data", "conversations.json");
const VISTAS_PATH = path.join(__dirname, "..", "data", "conversas-vistas.json");
const ESCONDIDAS_PATH = path.join(__dirname, "..", "data", "conversas-escondidas.json");
const NAO_LIDA_MANUAL_PATH = path.join(__dirname, "..", "data", "conversas-nao-lida-manual.json");
// Quanto tempo fica GUARDADO no arquivo (painel/historico) - baseado em
// idade, nao em quantidade: mensagens com mais de 30 dias sao descartadas.
// Isso e DIFERENTE de quanto e mandado pro Claude a cada resposta (ver
// MAX_CONTEXT_MESSAGES em claude.js) - guardar 30 dias no arquivo e barato,
// mandar 30 dias inteiros pro Claude a cada mensagem e que custaria caro.
const RETENCAO_DIAS = 30;
const RETENCAO_MS = RETENCAO_DIAS * 24 * 60 * 60 * 1000;
// Trava de seguranca (nao deixa um numero MUITO ativo estourar o arquivo
// mesmo dentro dos 30 dias) - na pratica dificilmente e atingida.
const MAX_HISTORY_MESSAGES = 2000;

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

// Aplica a regra de retencao (30 dias + trava de quantidade) numa lista de
// mensagens - usado tanto no dia a dia (appendMessage) quanto na importacao.
function aplicarRetencao(mensagens) {
  const limite = Date.now() - RETENCAO_MS;
  return mensagens.filter((m) => (m.at || 0) >= limite).slice(-MAX_HISTORY_MESSAGES);
}

// Junta o historico de duas chaves de telefone diferentes que na verdade
// sao o MESMO paciente (bug do @lid - ver lidMapStore.js) - usado quando o
// sistema aprende, tarde, que uma chave que ja tinha conversa propria na
// verdade era so o @lid (ou vice-versa) de um contato que ja tinha
// historico sob o telefone real. Depois de mesclar, tudo passa a viver so
// na chave "real"; a chave antiga e removida - resolve os contatos
// duplicados que apareciam no painel.
export function mesclarConversas(chaveAntiga, chaveReal) {
  if (!chaveAntiga || !chaveReal || chaveAntiga === chaveReal) return;
  const data = loadAll();
  const historicoAntigo = data[chaveAntiga];
  if (!historicoAntigo || historicoAntigo.length === 0) return; // nada pra mesclar
  const historicoReal = data[chaveReal] || [];
  const combinado = [...historicoReal, ...historicoAntigo].sort((a, b) => (a.at || 0) - (b.at || 0));
  data[chaveReal] = aplicarRetencao(combinado);
  delete data[chaveAntiga];
  saveAll(data);
}

export function getHistory(phone) {
  const data = loadAll();
  return data[phone] ?? [];
}

export function appendMessage(phone, message) {
  const data = loadAll();
  const history = data[phone] ?? [];
  // "id" e usado pra poder excluir uma mensagem especifica depois (botao de
  // excluir no painel) - mensagens importadas de historico antigo podem nao
  // ter "id" ainda, entao a exclusao tambem aceita casar por "at" como
  // fallback (ver removeMessage).
  const comCarimbo = { ...message, id: message.id || randomUUID(), at: message.at || Date.now() };
  history.push(comCarimbo);
  data[phone] = aplicarRetencao(history);
  saveAll(data);
}

// Remove UMA mensagem especifica do historico de uma conversa (usado pelo
// botao de excluir mensagem no painel). Casa preferencialmente por "id";
// mensagens antigas (importadas antes desse campo existir) nao tem "id",
// entao nesse caso casa por "at" (timestamp), que ja era exibido no painel.
export function removeMessage(phone, messageId) {
  const data = loadAll();
  const history = data[phone];
  if (!history) return false;
  const antes = history.length;
  const restante = history.filter((m) => {
    const chave = m.id || String(m.at);
    return chave !== String(messageId);
  });
  if (restante.length === antes) return false; // nada foi removido
  data[phone] = restante;
  saveAll(data);
  return true;
}

export function resetConversation(phone) {
  const data = loadAll();
  delete data[phone];
  saveAll(data);
}

function loadVistas() {
  try {
    return JSON.parse(fs.readFileSync(VISTAS_PATH, "utf-8"));
  } catch {
    return {};
  }
}

function saveVistas(data) {
  fs.mkdirSync(path.dirname(VISTAS_PATH), { recursive: true });
  fs.writeFileSync(VISTAS_PATH, JSON.stringify(data, null, 2), "utf-8");
}

// Marca que a secretaria acabou de abrir/ver essa conversa AGORA - usado
// pra calcular quantas mensagens do PACIENTE chegaram depois disso (o
// "badge" verde com numero de nao lidas, igual o WhatsApp de verdade).
// Guardado em arquivo (nao em memoria/localStorage) pra ser a mesma
// contagem em qualquer navegador/dispositivo que abrir o painel.
export function marcarConversaVista(phone) {
  const data = loadVistas();
  data[phone] = Date.now();
  saveVistas(data);
  // Abrir a conversa tambem tira a marcacao manual de "nao lida" (bolinha
  // verde sem numero) - ver marcarNaoLidaManual abaixo.
  limparNaoLidaManual(phone);
}

function loadNaoLidaManual() {
  try {
    return JSON.parse(fs.readFileSync(NAO_LIDA_MANUAL_PATH, "utf-8"));
  } catch {
    return {};
  }
}

function saveNaoLidaManual(data) {
  fs.mkdirSync(path.dirname(NAO_LIDA_MANUAL_PATH), { recursive: true });
  fs.writeFileSync(NAO_LIDA_MANUAL_PATH, JSON.stringify(data, null, 2), "utf-8");
}

// "Marcar como nao lida" (menu de contexto, clique direito numa conversa)
// - forca uma bolinha verde de nao lida SEM numero (a contagem real de
// mensagens nao lidas continua calculada normalmente por baixo; essa
// marcacao so aparece enquanto a contagem real for 0). Assim que o
// paciente mandar mensagem nova, a contagem real passa a ser > 0 e o
// badge com numero assume sozinho (ver naoLidaForcada em
// listConversations) - nao precisa de nenhuma logica extra pra isso.
export function marcarNaoLidaManual(phone) {
  const data = loadNaoLidaManual();
  data[phone] = true;
  saveNaoLidaManual(data);
}

export function limparNaoLidaManual(phone) {
  const data = loadNaoLidaManual();
  if (!(phone in data)) return;
  delete data[phone];
  saveNaoLidaManual(data);
}

function loadEscondidas() {
  try {
    return JSON.parse(fs.readFileSync(ESCONDIDAS_PATH, "utf-8"));
  } catch {
    return {};
  }
}

function saveEscondidas(data) {
  fs.mkdirSync(path.dirname(ESCONDIDAS_PATH), { recursive: true });
  fs.writeFileSync(ESCONDIDAS_PATH, JSON.stringify(data, null, 2), "utf-8");
}

// "Excluir" uma conversa marcada como SPAM nao apaga o historico de
// verdade - so esconde ela da lista "Todas", mantendo na lista "Spam"
// (guarda o timestamp de quando foi escondida). Se a pessoa mandar
// mensagem de novo depois disso, a conversa volta a aparecer em "Todas"
// sozinha (ver naoEscondidaDaLista abaixo, que compara com a ultima
// mensagem) - ate ser excluida de novo.
export function esconderConversaDaListaNormal(phone) {
  const data = loadEscondidas();
  data[phone] = Date.now();
  saveEscondidas(data);
}

// True se essa conversa deve ficar de fora da lista "Todas" agora - so
// fica escondida enquanto NAO chegar mensagem nova desde que foi
// escondida (comparado com o "at" da ultima mensagem do historico).
export function estaEscondidaDaListaNormal(phone, lastAt) {
  const data = loadEscondidas();
  const escondidaEm = data[phone];
  if (!escondidaEm) return false;
  return (lastAt || 0) <= escondidaEm;
}

// Lista todas as conversas conhecidas, da mais recente pra mais antiga -
// usada pelo painel pra mostrar a lista de pacientes com quem responder.
export function listConversations() {
  const data = loadAll();
  const vistas = loadVistas();
  const naoLidaManual = loadNaoLidaManual();
  return Object.entries(data)
    .map(([phone, history]) => {
      const last = history[history.length - 1];
      const ultimaVisita = vistas[phone] || 0;
      // "nao lida" = mensagem do PACIENTE (role "user") chegada depois da
      // ultima vez que a secretaria abriu essa conversa.
      const naoLidas = history.filter((m) => m.role === "user" && (m.at || 0) > ultimaVisita).length;
      // Marcacao manual (bolinha verde sem numero) - so vale enquanto a
      // contagem real acima ainda for 0 (assim que tiver mensagem nova de
      // verdade, o numero normal assume, ver comentario em
      // marcarNaoLidaManual).
      const naoLidaForcada = naoLidas === 0 && !!naoLidaManual[phone];
      return {
        phone,
        lastMessage: last?.content ?? "",
        lastRole: last?.role ?? null,
        lastHuman: !!last?.human,
        lastAt: last?.at ?? 0,
        naoLidas,
        naoLidaForcada,
        escondidaDaTodas: estaEscondidaDaListaNormal(phone, last?.at ?? 0),
      };
    })
    .sort((a, b) => b.lastAt - a.lastAt);
}

// Importa um lote de mensagens pra uma conversa que AINDA NAO TEM historico
// local - usado pelo botao "Importar historico do WhatsApp" no painel.
// Nunca sobrescreve uma conversa que ja tem mensagens (pra nao bagunçar
// nada que ja esta rodando ao vivo) - retorna true se realmente importou.
export function importarHistoricoSeVazio(phone, mensagens) {
  const data = loadAll();
  if (data[phone] && data[phone].length > 0) {
    return false; // ja tem historico local, nao mexe
  }
  data[phone] = aplicarRetencao(mensagens);
  saveAll(data);
  return true;
}

// Busca um termo dentro do CONTEUDO das mensagens de cada conversa (nao so
// na ultima) - como a busca de verdade do WhatsApp, que acha uma mensagem
// antiga mesmo que nao seja a mais recente. Retorna, pra cada telefone que
// bateu, a mensagem mais recente que contem o termo (pra usar como preview
// no lugar da ultima mensagem da conversa).
export function buscarPorConteudo(termo) {
  const data = loadAll();
  const termoLower = termo.toLowerCase();
  const resultados = [];
  for (const [phone, history] of Object.entries(data)) {
    for (let i = history.length - 1; i >= 0; i--) {
      if ((history[i].content || "").toLowerCase().includes(termoLower)) {
        resultados.push({ phone, mensagem: history[i] });
        break; // so a mais recente que bateu, por telefone
      }
    }
  }
  return resultados;
}
