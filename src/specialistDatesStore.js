// Guarda as proximas datas em que um especialista (ex: Dra. Patricia, dia
// de Orto) vai atender. Duas fontes, combinadas:
// - MANUAL: cadastrada aqui pelo consultorio (data/specialist-dates.json) -
//   util pra mudancas de ultima hora ou quando ainda nao tem NENHUM
//   paciente agendado ainda (a fonte automatica abaixo so enxerga dias que
//   ja tem agendamento).
// - AUTOMATICA: descoberta sozinha, buscando na Clinicorp quais dias
//   futuros ja tem pelo menos um agendamento com esse profissional -
//   assim nao precisa recadastrar toda vez que a agenda for definida.
//   Guardada em arquivo (data/specialist-dates-auto-cache.json) e NAO
//   expira sozinha por tempo - uma vez descoberta, uma data continua
//   valendo pra sempre ate alguem mandar atualizar de novo (botao no
//   painel). Isso e proposital: dia de atendimento fixo raramente muda, e
//   ficar reconsultando a Clinicorp toda hora so gastaria cota a toa (e
//   antes disso, um cache com validade de 30min fazia o dado "sumir" e
//   pedir de novo cada vez que o servidor reiniciava/tinha deploy).
//
// Persistido em arquivo (nao em memoria) porque isso e informacao real do
// negocio - nao deve sumir se o servidor reiniciar.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import * as clinicorp from "./clinicorp.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "..", "data", "specialist-dates.json");
const AUTO_CACHE_PATH = path.join(__dirname, "..", "data", "specialist-dates-auto-cache.json");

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

function loadAutoCache() {
  try {
    return JSON.parse(fs.readFileSync(AUTO_CACHE_PATH, "utf-8"));
  } catch {
    return {};
  }
}

function saveAutoCache(data) {
  fs.mkdirSync(path.dirname(AUTO_CACHE_PATH), { recursive: true });
  fs.writeFileSync(AUTO_CACHE_PATH, JSON.stringify(data, null, 2), "utf-8");
}

function hoje() {
  return new Date().toISOString().slice(0, 10);
}

// Retorna as datas futuras MANUAIS configuradas para um profissional, ja
// ordenadas e sem datas que ja passaram (remove automaticamente).
export function getDates(professionalName) {
  const data = loadAll();
  const datas = (data[professionalName] || []).filter((d) => d >= hoje()).sort();
  if (datas.length !== (data[professionalName] || []).length) {
    data[professionalName] = datas;
    saveAll(data); // limpa datas passadas do arquivo
  }
  return datas;
}

export function addDate(professionalName, date) {
  const data = loadAll();
  if (!data[professionalName]) data[professionalName] = [];
  if (!data[professionalName].includes(date)) {
    data[professionalName].push(date);
    data[professionalName].sort();
  }
  saveAll(data);
  return data[professionalName];
}

export function removeDate(professionalName, date) {
  const data = loadAll();
  data[professionalName] = (data[professionalName] || []).filter((d) => d !== date);
  saveAll(data);
  return data[professionalName];
}

// Busca as datas futuras em que um profissional ja tem pelo menos um
// agendamento na Clinicorp. So funciona se dentistPersonId for informado.
// "forcarAtualizacao" ignora o cache e busca de novo na Clinicorp mesmo
// que ja tenha um valor guardado - usado pelo botao "Atualizar" do painel.
// Em caso de erro na Clinicorp, devolve o ultimo cache que tiver (mesmo
// antigo) em vez de quebrar a resposta do bot.
async function getDatesAutoDaClinicorp(professionalName, dentistPersonId, forcarAtualizacao = false) {
  if (!dentistPersonId) return { datas: [], atualizadoEm: null };
  const cache = loadAutoCache();
  const entrada = cache[professionalName];
  if (entrada && !forcarAtualizacao) return entrada;

  try {
    const datas = await clinicorp.listFutureDatesWithAppointments(dentistPersonId);
    const nova = { datas, atualizadoEm: Date.now() };
    cache[professionalName] = nova;
    saveAutoCache(cache);
    return nova;
  } catch (err) {
    console.error(
      `[specialistDatesStore] erro ao buscar datas automaticas de ${professionalName}:`,
      err.response?.data || err.message
    );
    return entrada || { datas: [], atualizadoEm: null };
  }
}

// Combina as datas manuais com as descobertas automaticamente na
// Clinicorp (sem duplicar), ja ordenadas - e isso que o prompt do agente
// usa de verdade. Retorna tambem "atualizadoEm" (quando a parte automatica
// foi buscada na Clinicorp pela ultima vez), pro painel poder mostrar.
export async function getDatesCombinadas(professionalName, dentistPersonId, forcarAtualizacao = false) {
  const manuais = getDates(professionalName);
  const { datas: automaticas, atualizadoEm } = await getDatesAutoDaClinicorp(professionalName, dentistPersonId, forcarAtualizacao);
  const hojeStr = hoje();
  const combinadas = [...new Set([...manuais, ...automaticas])].filter((d) => d >= hojeStr).sort();
  return { dates: combinadas, atualizadoEm };
}
