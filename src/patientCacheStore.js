// Guarda um resumo FIXO (nome, sexo, ID interno) de cada paciente ja
// encontrado na Clinicorp, por telefone - separado do historico de
// conversa, que tem um limite de mensagens e pode "esquecer" coisas ditas
// no comeco de uma conversa longa.
//
// Isso resolve dois problemas:
// 1. O bot continua sabendo o nome/tratamento do paciente mesmo se essa
//    informacao ja tiver rolado pra fora da janela de historico.
// 2. Evita bater na Clinicorp so pra redescobrir "quem e esse paciente" -
//    so busca de novo quando o cache vencer ou quando for de fato EXECUTAR
//    uma acao (agendar, remarcar, cancelar), onde vale a pena confirmar
//    que o ID ainda esta certo.
//
// Salvo em arquivo (mesmo padrao dos outros stores), pra funcionar entre os
// processos do servidor do WhatsApp e do painel.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "..", "data", "patient-cache.json");

// Dados cadastrais mudam raramente - 30 dias de validade e um bom
// equilibrio entre "nao bater na Clinicorp toda hora" e "nao ficar com
// informacao desatualizada por tempo demais".
const VALIDADE_MS = 30 * 24 * 60 * 60 * 1000;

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

// Retorna o resumo em cache, ou null se nunca foi guardado ou se ja venceu.
export function obterPacienteEmCache(phone) {
  const data = loadAll();
  const entry = data[phone];
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > VALIDADE_MS) return null;
  return entry;
}

export function guardarPacienteEmCache(phone, { patientId, nome, sexo }) {
  const data = loadAll();
  data[phone] = { patientId, nome, sexo, cachedAt: Date.now() };
  saveAll(data);
}
