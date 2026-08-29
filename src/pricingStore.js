// Guarda a tabela de valores que o agente usa pra responder sobre precos -
// editavel em tempo real pelo painel (aba "Valores"), sem precisar mexer no
// codigo. O prompt do agente le esse arquivo em toda mensagem, entao uma
// mudanca feita no painel vale imediatamente pra proxima resposta do bot.
//
// Dois tipos de item:
// - porDente: material de faceta/lente (resina, porcelana, etc) com preco
//   POR DENTE - o bot multiplica pela quantidade de dentes que o paciente
//   quer e sempre fala como estimativa ("a partir de").
// - fixo: procedimento com valor unico e fechado (limpeza, clareamento,
//   etc), sem depender de quantidade.
//
// Qualquer coisa que NAO estiver aqui, o bot foi instruido a dizer que so
// da pra saber o valor numa avaliacao presencial - nunca inventa preco.
//
// Salvo em arquivo (mesmo padrao dos outros stores), pra funcionar entre os
// processos do servidor do WhatsApp e do painel.

import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "..", "data", "pricing.json");

function loadAll() {
  try {
    const raw = fs.readFileSync(DATA_PATH, "utf-8");
    const data = JSON.parse(raw);
    return { porDente: data.porDente || [], fixo: data.fixo || [] };
  } catch {
    return { porDente: [], fixo: [] };
  }
}

function saveAll(data) {
  fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true });
  fs.writeFileSync(DATA_PATH, JSON.stringify(data, null, 2), "utf-8");
}

export function listarPrecos() {
  return loadAll();
}

export function adicionarPrecoPorDente({ nome, precoPorDente, notas }) {
  const data = loadAll();
  data.porDente.push({
    id: crypto.randomUUID(),
    nome: String(nome).trim(),
    precoPorDente: Number(precoPorDente),
    notas: (notas || "").trim(),
  });
  saveAll(data);
  return data;
}

export function adicionarPrecoFixo({ nome, preco, notas }) {
  const data = loadAll();
  data.fixo.push({
    id: crypto.randomUUID(),
    nome: String(nome).trim(),
    preco: Number(preco),
    notas: (notas || "").trim(),
  });
  saveAll(data);
  return data;
}

export function removerPreco(tipo, id) {
  const data = loadAll();
  const chave = tipo === "fixo" ? "fixo" : "porDente";
  data[chave] = data[chave].filter((item) => item.id !== id);
  saveAll(data);
  return data;
}
