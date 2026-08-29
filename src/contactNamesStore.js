// Cache dos nomes de contato buscados na Z-API (o nome salvo na agenda do
// celular conectado da clinica, se houver), pra nao precisar consultar a
// Z-API toda vez que o painel atualiza a lista de conversas.
//
// Salvo em arquivo (mesmo padrao dos outros stores), pra funcionar entre
// os processos do servidor do WhatsApp e do painel.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "..", "data", "contact-names.json");

// Depois desse tempo, tenta buscar de novo na Z-API (caso a secretaria
// tenha salvo/atualizado o contato na agenda nesse meio tempo).
const VALIDADE_MS = 7 * 24 * 60 * 60 * 1000; // 7 dias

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

// Retorna o nome em cache, ou null se nunca foi buscado ou se ja venceu a
// validade (nesse ultimo caso, o chamador deve buscar de novo).
export function getCachedName(phone) {
  const data = loadAll();
  const entry = data[phone];
  if (!entry) return null;
  if (Date.now() - entry.at > VALIDADE_MS) return null;
  return entry.name;
}

export function setCachedName(phone, name) {
  const data = loadAll();
  data[phone] = { name, at: Date.now() };
  saveAll(data);
}
