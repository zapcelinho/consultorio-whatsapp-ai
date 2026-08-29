// Registra o custo estimado (em USD) de cada chamada feita ao Claude por
// esse projeto - pra dar visibilidade de gasto direto no painel, sem
// precisar entrar no Console da Anthropic toda hora.
//
// IMPORTANTE: e uma ESTIMATIVA calculada a partir da contagem de tokens que
// a propria API do Claude devolve em cada resposta (usage.input_tokens /
// usage.output_tokens), multiplicada pelo preco por token do modelo. E o
// jeito mais exato de saber quanto UMA mensagem especifica custou (mais
// exato que o Console, que so mostra totais agregados). Mas nao substitui
// a fatura oficial da Anthropic - pequenas diferencas de arredondamento ou
// mudancas de preco nao refletidas aqui podem existir.
//
// Salvo em arquivo (mesmo padrao de pauseStore/conversationStore), pra
// funcionar entre os processos do servidor do WhatsApp e do painel.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "..", "data", "costs.json");
const MAX_ENTRIES = 1000; // mantem so os ultimos registros, pra nao crescer sem limite

function loadAll() {
  try {
    const raw = fs.readFileSync(DATA_PATH, "utf-8");
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

function saveAll(entries) {
  fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true });
  fs.writeFileSync(DATA_PATH, JSON.stringify(entries, null, 2), "utf-8");
}

// origem: "bot" (resposta automatica ao paciente) ou "sugestao" (rascunho
// gerado pelo botao Sugerir resposta no painel)
export function registrarCusto({ phone, origem, custoUsd, inputTokens, outputTokens }) {
  const entries = loadAll();
  entries.push({ phone, origem, custoUsd, inputTokens, outputTokens, at: Date.now() });
  saveAll(entries.slice(-MAX_ENTRIES));
}

export function listarCustos(limite = 100) {
  const entries = loadAll();
  return entries.slice(-limite).reverse(); // mais recente primeiro
}

// Resumo pro painel: gasto de hoje, do mes e o total registrado (sempre
// respeitando o fuso de Sao Paulo, pra "hoje" bater com o horario local).
export function resumoCustos() {
  const entries = loadAll();
  const hojeStr = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
  const mesStr = hojeStr.slice(0, 7);

  let hoje = 0, mes = 0, total = 0;
  for (const e of entries) {
    const dataEntrada = new Date(e.at).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
    total += e.custoUsd;
    if (dataEntrada.slice(0, 7) === mesStr) mes += e.custoUsd;
    if (dataEntrada === hojeStr) hoje += e.custoUsd;
  }
  return { hoje, mes, total, quantidadeChamadas: entries.length };
}
