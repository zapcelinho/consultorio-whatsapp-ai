// Cache generico e DURAVEL (sem expirar sozinho por tempo) pra listas
// puxadas da Clinicorp que sao caras/lentas de recalcular toda vez
// (Confirmar Orto, Convite de manutencao, Orcamentos em aberto). Guarda em
// arquivo, entao sobrevive a reinicio/deploy do servidor - so atualiza de
// novo quando o usuario clica em "Atualizar" no painel, explicitamente.
//
// Diferente de um cache com TTL (que a gente tinha antes pras datas de
// especialista): aqui a decisao de "isso ainda vale?" e sempre do usuario,
// nunca automatica - o dado so muda quando alguem manda atualizar.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "..", "data", "pulled-data-cache.json");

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

export function salvarCache(chave, dados) {
  const all = loadAll();
  all[chave] = { dados, atualizadoEm: Date.now() };
  saveAll(all);
}

// Retorna { dados, atualizadoEm } ou null se nunca foi puxado ainda.
export function obterCache(chave) {
  const all = loadAll();
  return all[chave] || null;
}
