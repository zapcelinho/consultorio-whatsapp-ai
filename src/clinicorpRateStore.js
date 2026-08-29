// Registra o horario de cada chamada REAL feita a API da Clinicorp (nao as
// que vem do cache), pra dar visibilidade de quanto resta do limite de
// requisicoes por hora do plano deles, direto no painel administrativo.
//
// Salvo em arquivo (mesmo padrao dos outros stores), pra funcionar entre
// os processos do servidor do WhatsApp e do painel - os dois consomem a
// MESMA cota da Clinicorp (a conta e uma so).

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "..", "data", "clinicorp-requests.json");

// Confirmado com a Clinicorp: 25 requisicoes/hora no plano padrao (da pra
// pedir upgrade pra 100/h). Se isso mudar, atualizar aqui.
export const LIMITE_REQUISICOES_POR_HORA = 25;
const JANELA_MS = 60 * 60 * 1000; // 1 hora

function loadAll() {
  try {
    const raw = fs.readFileSync(DATA_PATH, "utf-8");
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

function saveAll(timestamps) {
  fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true });
  fs.writeFileSync(DATA_PATH, JSON.stringify(timestamps), "utf-8");
}

// Chamado toda vez que uma requisicao de verdade sai para a API da
// Clinicorp (chamadas que vieram do cache NAO devem chamar isso, ja que
// nao consomem a cota de novo).
export function registrarRequisicao() {
  const agora = Date.now();
  // guarda so as ultimas 2h de historico, pra o arquivo nao crescer a toa
  const timestamps = loadAll().filter((t) => agora - t < JANELA_MS * 2);
  timestamps.push(agora);
  saveAll(timestamps);
}

// Estado atual da cota: quantas foram usadas na ultima hora (janela
// deslizante, nao "hora do relogio"), quantas restam, e em quantos ms a
// requisicao mais antiga "sai" da janela (ou seja, quando abre 1 vaga).
export function statusCota() {
  const agora = Date.now();
  const timestamps = loadAll()
    .filter((t) => agora - t < JANELA_MS)
    .sort((a, b) => a - b);

  const usadas = timestamps.length;
  const restantes = Math.max(0, LIMITE_REQUISICOES_POR_HORA - usadas);
  const maisAntiga = timestamps[0];
  const resetaEmMs = maisAntiga ? Math.max(0, JANELA_MS - (agora - maisAntiga)) : 0;

  return { usadas, limite: LIMITE_REQUISICOES_POR_HORA, restantes, resetaEmMs };
}
