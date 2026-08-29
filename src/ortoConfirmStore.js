// Guarda quais confirmacoes de "dia de Orto" ja foram enviadas de fato,
// por data + paciente - assim o painel mostra quem ja foi confirmado mesmo
// depois de recarregar a pagina (ou de outro dispositivo), e evita a duvida
// de "isso ja foi mandado?" quando o mesmo dia e revisitado no painel.
//
// Salvo em arquivo (mesmo padrao dos outros stores: patientCacheStore.js,
// pulledDataCache.js etc), pra sobreviver a reinicio/deploy do servidor.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "..", "data", "orto-confirm-sent.json");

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

function chave(date, patientPersonId) {
  return `${date}_${patientPersonId}`;
}

// True se ja foi enviada uma confirmacao pra esse paciente, para essa data
// especifica de consulta (1 dia antes e no dia da consulta contam como
// datas de ENVIO diferentes - "date" aqui e a data de referencia usada na
// hora de montar a mensagem, nao a data do agendamento em si quando os dois
// coincidem no "dia da consulta").
export function foiConfirmado(date, patientPersonId) {
  const data = loadAll();
  return !!data[chave(date, patientPersonId)];
}

export function marcarConfirmado(date, patientPersonId) {
  const data = loadAll();
  data[chave(date, patientPersonId)] = { enviadoEm: Date.now() };
  saveAll(data);
}
