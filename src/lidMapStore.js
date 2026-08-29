// Mapeia identificadores "@lid" do WhatsApp (Linked ID - um id de
// privacidade que o WhatsApp as vezes manda no lugar do telefone real) de
// volta pro numero de telefone de verdade.
//
// Contexto (documentado pela propria Z-API): o campo "phone" de um webhook
// pode vir como o numero real ("554499999999") OU como um "@lid"
// ("999999999999999@lid"), dependendo da configuracao de privacidade do
// contato. Quando os dois aparecem juntos no mesmo evento (via campo
// "chatLid"), guardamos essa relacao aqui. Da proxima vez que um evento
// trouxer SO o @lid (sem o numero junto - isso acontece, por exemplo, com
// os webhooks de "mensagem enviada por mim" quando a secretaria responde
// manualmente), resolvemos pro numero real ja conhecido - em vez de criar
// uma conversa nova e separada pro mesmo paciente (foi exatamente esse bug
// que causava contatos duplicados no painel).
//
// Salvo em arquivo pelo mesmo motivo de sempre: bot e painel rodam em
// processos separados.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { mesclarConversas } from "./conversationStore.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "..", "data", "lid-map.json");

function loadAll() {
  try {
    return JSON.parse(fs.readFileSync(DATA_PATH, "utf-8"));
  } catch {
    return {};
  }
}

function saveAll(data) {
  fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true });
  fs.writeFileSync(DATA_PATH, JSON.stringify(data, null, 2), "utf-8");
}

export function salvarMapeamentoLid(lid, phoneReal) {
  if (!lid || !phoneReal || lid === phoneReal) return;
  const data = loadAll();
  if (data[lid] === phoneReal) return; // ja sabia, evita escrever a toa
  data[lid] = phoneReal;
  saveAll(data);
  // So agora aprendemos essa relacao - se ja existia uma conversa separada
  // guardada sob o @lid (de antes de sabermos que era o mesmo contato),
  // junta tudo debaixo do numero real, pra nao ficar duplicado no painel.
  mesclarConversas(lid, phoneReal);
}

export function resolverLid(lid) {
  const data = loadAll();
  return data[lid] || null;
}

// Manutencao: percorre TODOS os mapeamentos @lid->telefone real ja
// aprendidos e mescla qualquer conversa que ainda esteja separada sob a
// chave antiga do @lid - corrige duplicatas que ja existiam ANTES dessa
// mesclagem automatica existir (chamado uma vez no boot do servidor).
export function reconciliarConversasComLid() {
  const data = loadAll();
  for (const [lid, phoneReal] of Object.entries(data)) {
    mesclarConversas(lid, phoneReal);
  }
}
