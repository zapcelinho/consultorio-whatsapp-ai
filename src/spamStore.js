// Marca telefones como "spam" - numeros que NAO sao pacientes de verdade
// (propaganda, ou numeros pessoais como o do dono do consultorio, da
// secretaria, etc, usados so pra testar o sistema). Uma vez marcado:
// - some da aba "Todas" do painel (so aparece na aba "Spam")
// - o bot para de responder esse numero automaticamente (nao faz sentido
//   ele tratar o dono da clinica como se fosse um paciente)
//
// Salvo em arquivo (mesmo padrao dos outros stores), pra funcionar entre os
// processos do servidor do WhatsApp e do painel.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "..", "data", "spam.json");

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

export function marcarComoSpam(phone) {
  const data = loadAll();
  data[phone] = { at: Date.now() };
  saveAll(data);
}

export function desmarcarComoSpam(phone) {
  const data = loadAll();
  delete data[phone];
  saveAll(data);
}

export function ehSpam(phone) {
  const data = loadAll();
  return !!data[phone];
}

export function listarSpam() {
  const data = loadAll();
  return Object.keys(data);
}
