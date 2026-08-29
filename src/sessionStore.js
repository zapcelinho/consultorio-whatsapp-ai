// Sessoes de login do painel administrativo. Guardado em arquivo (mesmo
// motivo de sempre: bot e painel rodam em processos separados) - mas na
// pratica so o admin-server.js usa isso, ja que o login e so do painel.
//
// Sessao "fica salva depois do primeiro login" = expira em 1 ano. Isso e
// seguro porque o token e um segredo aleatorio de 256 bits guardado num
// cookie HttpOnly (o navegador nunca expoe ele pra JavaScript, e ele nunca
// e reenviado por fora do dominio do painel) - nao e igual deixar uma
// senha fraca salva. Pra "deslogar" um dispositivo especifico (ex: celular
// perdido/roubado), da pra revogar so aquela sessao sem trocar a senha de
// todo mundo.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { randomBytes } from "crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "..", "data", "sessions.json");
const DURACAO_MS = 365 * 24 * 60 * 60 * 1000; // 1 ano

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

// Remove sessoes vencidas - chamado sempre que mexemos no arquivo, pra ele
// nao crescer pra sempre.
function limparVencidas(data) {
  const agora = Date.now();
  for (const token of Object.keys(data)) {
    if (data[token].expiraEm < agora) delete data[token];
  }
  return data;
}

export function criarSessao(descricao = "") {
  const data = limparVencidas(loadAll());
  const token = randomBytes(32).toString("hex"); // 256 bits, imprevisivel
  data[token] = { criadaEm: Date.now(), expiraEm: Date.now() + DURACAO_MS, descricao };
  saveAll(data);
  return token;
}

export function sessaoValida(token) {
  if (!token) return false;
  const data = loadAll();
  const sessao = data[token];
  if (!sessao) return false;
  if (sessao.expiraEm < Date.now()) return false;
  return true;
}

export function revogarSessao(token) {
  const data = loadAll();
  if (!(token in data)) return false;
  delete data[token];
  saveAll(data);
  return true;
}

// Lista sessoes ativas (pra uma futura tela de "dispositivos conectados",
// se algum dia fizer sentido) - por enquanto so uso interno/debug.
export function listarSessoes() {
  const data = limparVencidas(loadAll());
  saveAll(data);
  return Object.entries(data).map(([token, s]) => ({
    tokenParcial: token.slice(0, 8) + "...",
    criadaEm: s.criadaEm,
    expiraEm: s.expiraEm,
    descricao: s.descricao,
  }));
}
