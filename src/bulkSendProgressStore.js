// Acompanha o progresso AO VIVO de um disparo em massa em andamento (Orto,
// convite de manutencao, orcamentos em aberto, ou envio manual de varios
// itens) - pra o painel poder mostrar uma lista com o status de cada
// mensagem (aguardando / enviando / enviada / erro) enquanto o envio ainda
// esta rolando, em vez de só saber o resultado no final.
//
// So existe UM disparo por vez (nao faz sentido dois ao mesmo tempo, ja que
// eh o mesmo numero de WhatsApp enviando) - por isso e um unico arquivo com
// o estado atual, nao uma lista por telefone.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "..", "data", "bulk-send-progress.json");

// Se o ultimo item foi concluido ha mais desse tempo, o progresso "some"
// sozinho na proxima leitura (autolimpeza), mesmo que ninguem tenha clicado
// em "Limpar".
const AUTO_LIMPAR_APOS_MS = 10 * 60 * 1000; // 10 minutos

function loadRaw() {
  try {
    return JSON.parse(fs.readFileSync(DATA_PATH, "utf-8"));
  } catch {
    return null;
  }
}

function saveRaw(data) {
  fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true });
  fs.writeFileSync(DATA_PATH, JSON.stringify(data, null, 2), "utf-8");
}

// Comeca um novo disparo, com todos os itens em "aguardando". Sobrescreve
// qualquer progresso anterior (so existe um disparo por vez).
export function iniciarProgresso(items) {
  const data = {
    iniciadoEm: Date.now(),
    finalizadoEm: null,
    controle: { pausado: false },
    itens: items.map((item) => ({
      phone: item.phone,
      name: item.name || item.phone,
      status: "aguardando", // aguardando | enviando | enviado | erro | excluido
      enviadoEm: null,
      erro: null,
    })),
  };
  saveRaw(data);
}

// Pausa/retoma o disparo em andamento - checado pelo bulkSender.js entre
// um item e outro (e durante as pausas anti-spam), pra ter efeito quase
// imediato em vez de so no fim da lista.
export function pausarEnvio() {
  const data = loadRaw();
  if (!data) return;
  data.controle = { ...(data.controle || {}), pausado: true };
  saveRaw(data);
}

export function retomarEnvio() {
  const data = loadRaw();
  if (!data) return;
  data.controle = { ...(data.controle || {}), pausado: false };
  saveRaw(data);
}

// Le so o controle (pausado) - usado pelo bulkSender.js, inclusive quando
// chamado por script de linha de comando (sem nenhum progresso iniciado
// ainda), por isso sempre devolve um valor default seguro.
export function obterControle() {
  const data = loadRaw();
  return (data && data.controle) || { pausado: false };
}

function marcarFinalizadoSeAcabou(data) {
  if (data.itens.every((i) => ["enviado", "erro", "excluido"].includes(i.status))) {
    data.finalizadoEm = Date.now();
  }
}

// Exclui UM item especifico que ainda esta "aguardando" (ainda nao foi
// enviado nem esta sendo enviado agora) - o bulkSender.js pula esse item
// sem tentar mandar, quando chegar nele. Nao faz nada se o item ja foi
// enviado, deu erro, ou esta enviando neste exato momento (evita excluir
// algo que ja saiu ou esta saindo).
export function excluirItem(indice) {
  const data = loadRaw();
  if (!data || !data.itens[indice]) return;
  if (data.itens[indice].status === "aguardando") {
    data.itens[indice] = { ...data.itens[indice], status: "excluido" };
    marcarFinalizadoSeAcabou(data);
    saveRaw(data);
  }
}

// Exclui TODOS os itens que ainda estao "aguardando" de uma vez - e o
// jeito de parar o restante de um disparo (substituiu o antigo
// "Cancelar", que parava tudo-ou-nada sem deixar escolher item por item).
export function excluirTodosPendentes() {
  const data = loadRaw();
  if (!data) return;
  data.itens = data.itens.map((i) => (i.status === "aguardando" ? { ...i, status: "excluido" } : i));
  marcarFinalizadoSeAcabou(data);
  saveRaw(data);
}

// Atualiza UM item pelo indice (posicao na lista original) - usado pelo
// callback de progresso do bulkSender.js a cada passo do envio.
export function atualizarItemProgresso(indice, patch) {
  const data = loadRaw();
  if (!data || !data.itens[indice]) return;
  data.itens[indice] = { ...data.itens[indice], ...patch };
  marcarFinalizadoSeAcabou(data);
  saveRaw(data);
}

// Le o progresso atual - se ja passou muito tempo desde o ultimo item
// concluido, limpa sozinho antes de devolver (autolimpeza).
export function obterProgresso() {
  const data = loadRaw();
  if (!data) return null;
  if (data.finalizadoEm && Date.now() - data.finalizadoEm > AUTO_LIMPAR_APOS_MS) {
    limparProgresso();
    return null;
  }
  return data;
}

export function limparProgresso() {
  try {
    fs.unlinkSync(DATA_PATH);
  } catch {
    // ja nao existia, tudo bem
  }
}
