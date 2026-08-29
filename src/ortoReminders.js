// Logica compartilhada para os dois fluxos de Orto:
// 1. Confirmar pacientes ja agendados com a Dra. Patricia num dia
// 2. Convidar pacientes sem agendamento futuro para marcar a manutencao
//
// Usado tanto pelos scripts de linha de comando quanto pelo painel web
// (admin-server.js).

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import * as clinicorp from "./clinicorp.js";
import { foiConfirmado } from "./ortoConfirmStore.js";
export { sendList } from "./bulkSender.js";

const PATRICIA_ID = 5112614079234048; // confirmado via listProfessionals()
const DIAS_A_FRENTE_PARA_VERIFICAR_AGENDAMENTO_FUTURO = 60;

// Endereco/nome da clinica vem do config/clinic.json (mesmo arquivo que o
// claude.js usa), pra mensagem de confirmacao mostrar o local certo sem
// precisar duplicar essa informacao fixa no codigo.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLINIC_CONFIG_PATH = path.join(__dirname, "..", "config", "clinic.json");
function loadClinicConfig() {
  try {
    return JSON.parse(fs.readFileSync(CLINIC_CONFIG_PATH, "utf-8"));
  } catch {
    return {};
  }
}
const clinic = loadClinicConfig();

function normalizePhone(raw) {
  const digits = (raw || "").replace(/\D/g, "");
  if (digits.startsWith("55") && digits.length >= 12) return digits;
  return `55${digits}`;
}

function formatDate(d) {
  return d.toISOString().slice(0, 10);
}

function formatDateBr(dateIso) {
  const [ano, mes, dia] = (dateIso || "").split("-");
  if (!ano || !mes || !dia) return dateIso || "";
  return `${dia}/${mes}/${ano}`;
}

// Calcula a diferenca em dias entre hoje e a data da consulta (comparando
// so o dia, sem hora) - e o que decide se a mensagem fala "hoje", "amanha"
// ou uma data especifica, em vez de sempre falar "amanha" independente de
// quando o lembrete for de fato enviado.
function diasAteConsulta(dateIso) {
  const hoje = new Date();
  const hojeSoData = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  const [ano, mes, dia] = dateIso.split("-").map(Number);
  const dataConsulta = new Date(ano, mes - 1, dia);
  return Math.round((dataConsulta - hojeSoData) / (24 * 60 * 60 * 1000));
}

function referenciaDoDia(dateIso) {
  const dias = diasAteConsulta(dateIso);
  if (dias === 0) return "hoje";
  if (dias === 1) return "amanha";
  return `no dia ${formatDateBr(dateIso)}`;
}

// Pequenas variacoes de saudacao e fechamento, para as mensagens nao
// saírem 100% identicas umas das outras (reduz padrao de spam).
const SAUDACOES = ["Oi", "Olá", "Oi, tudo bem?", "Olá, tudo bem?", "E aí", "Oii"];
const FECHAMENTOS_CONFIRMACAO = [
  "Qualquer duvida ou se precisar remarcar, e so responder essa mensagem.",
  "Se precisar remarcar ou tiver alguma duvida, e so chamar por aqui.",
  "Fico a disposicao se precisar remarcar ou tiver duvidas.",
  "Se surgir algum imprevisto, so me avisar por aqui que a gente remarca.",
  "Conto com voce! Qualquer coisa, e so responder essa mensagem.",
];
const FECHAMENTOS_CONVITE = [
  "Se quiser marcar, e so responder aqui com o melhor dia para voce.",
  "Qualquer coisa e so me chamar por aqui para agendarmos.",
  "Me avise se quiser marcar, e ja vejo os horarios disponiveis.",
  "Quando for bom para voce, e so me chamar que a gente organiza.",
  "Fico no aguardo, e so responder quando puder.",
];

function pickRandom(list) {
  return list[Math.floor(Math.random() * list.length)];
}

// Monta a frase principal com pequenas variacoes estruturais (nao so
// trocando saudacao/fechamento) para reduzir ainda mais a repeticao de
// padrao entre mensagens da mesma leva de envio.
function buildConfirmMessage(patientName, dateIso, horaInicio) {
  const firstName = patientName.trim().split(" ")[0];
  const saudacao = pickRandom(SAUDACOES);
  const fechamento = pickRandom(FECHAMENTOS_CONFIRMACAO);
  const quando = referenciaDoDia(dateIso);
  const corpo = pickRandom([
    `Passando para lembrar que ${quando} e dia de manutencao do aparelho ortodontico com a Dra. Patricia.`,
    `So um lembrete rapido: ${quando} tem sua manutencao de aparelho marcada com a Dra. Patricia.`,
    `Aqui e do consultorio - ${quando} e o dia da sua manutencao de aparelho com a Dra. Patricia.`,
    `Passando para confirmar: ${quando} voce tem manutencao de aparelho agendada com a Dra. Patricia.`,
  ]);
  const emoji = pickRandom(["😊", "🙂", "✅", ""]);
  const linhaAbertura = `${saudacao}, ${firstName}! ${corpo} Nos vemos la!${emoji ? " " + emoji : ""}`;

  // Bloco estruturado, igual ao formato usado quando um agendamento e
  // confirmado (data, hora, profissional, local) - da pro paciente uma
  // referencia clara pra conferir, em vez de so texto corrido.
  const linhasDetalhe = [
    `📅 Data: ${formatDateBr(dateIso)}`,
    `🕐 Horário: ${horaInicio}`,
    `👩‍⚕️ Profissional: Dra. Patricia`,
  ];
  if (clinic.address) linhasDetalhe.push(`📍 Local: ${clinic.address}`);

  return [linhaAbertura, linhasDetalhe.join("\n"), fechamento].join("\n\n");
}

function buildInviteMessage(patientName) {
  const firstName = patientName.trim().split(" ")[0];
  const saudacao = pickRandom(SAUDACOES);
  const fechamento = pickRandom(FECHAMENTOS_CONVITE);
  const corpo = pickRandom([
    `Ja faz algum tempo desde sua ultima manutencao do aparelho ortodontico com a Dra. Patricia. Que tal agendarmos a proxima?`,
    `Notei que ja faz algum tempo da sua ultima manutencao de aparelho com a Dra. Patricia. Vamos marcar a proxima?`,
    `Passando para lembrar que ja faz algum tempo desde sua ultima manutencao do aparelho com a Dra. Patricia. Quer marcar?`,
    `Aqui e do consultorio - ja faz algum tempo da sua ultima manutencao de aparelho. Vamos agendar a proxima com a Dra. Patricia?`,
  ]);
  const emoji = pickRandom(["😊", "🙂", ""]);
  return `${saudacao}, ${firstName}! ${corpo} ${emoji}\n\n${fechamento}`.replace(/\s+\n\n/, "\n\n");
}

// Lista os pacientes ja agendados com a Dra. Patricia num dia especifico
// (para confirmar presenca no "dia de Orto").
export async function getConfirmList(date) {
  const items = await clinicorp.listAppointmentsInRange({ from: date, to: date });
  const daPatricia = items.filter(
    (item) => item.Dentist_PersonId === PATRICIA_ID && !item.Canceled && !item.Deleted
  );
  return daPatricia.map((item) => ({
    patientPersonId: item.Patient_PersonId,
    name: item.PatientName,
    phone: normalizePhone(item.MobilePhone),
    time: `${item.fromTime}-${item.toTime}`,
    message: buildConfirmMessage(item.PatientName, date, item.fromTime),
    // "ortoDate" viaja junto com o item ate o envio (ver admin-server.js),
    // pra depois marcar no ortoConfirmStore.js que essa confirmacao ja foi
    // mandada pra esse paciente nessa data de referencia especifica.
    ortoDate: date,
    status: foiConfirmado(date, item.Patient_PersonId) ? "enviado" : undefined,
  }));
}

// Conta quantos pacientes ja estao agendados com a Dra. Patricia em cada
// uma das datas informadas - 1 requisicao a Clinicorp POR DATA (nao tem
// como pedir "todas de uma vez" nesse endpoint). Usado no card "Proximas
// datas de Orto" do painel, sob demanda (nao roda sozinho, pra nao gastar
// cota sem a pessoa pedir).
export async function countAppointmentsForDates(dates) {
  const resultado = {};
  for (const date of dates) {
    const items = await clinicorp.listAppointmentsInRange({ from: date, to: date });
    resultado[date] = items.filter(
      (item) => item.Dentist_PersonId === PATRICIA_ID && !item.Canceled && !item.Deleted
    ).length;
  }
  return resultado;
}

// Lista os pacientes atendidos pela Dra. Patricia nos ultimos N meses,
// pegando a ULTIMA visita de cada um. So chama quem ja completou (ou esta
// perto de completar) 1 mes desde essa ultima visita - a manutencao e
// mensal - e que ainda nao tem um novo agendamento marcado com ela.
export async function getInviteList(monthsBack = 3) {
  const hoje = new Date();

  // Busca as visitas da Dra. Patricia nos ultimos N meses, em janelas de
  // 30 dias (mais seguro e consistente com o resto do sistema).
  const visitas = [];
  for (let i = 0; i < monthsBack; i++) {
    const fim = new Date(hoje.getTime() - i * 30 * 24 * 60 * 60 * 1000);
    const inicio = new Date(fim.getTime() - 30 * 24 * 60 * 60 * 1000);
    const lote = await clinicorp.listAppointmentsInRange({
      from: formatDate(inicio),
      to: formatDate(fim),
    });
    visitas.push(...lote);
  }

  const visitasPatricia = visitas.filter(
    (item) => item.Dentist_PersonId === PATRICIA_ID && !item.Canceled && !item.Deleted
  );

  // Pega a visita mais recente de cada paciente dentro da janela buscada.
  const ultimaVisitaPorPaciente = new Map();
  for (const v of visitasPatricia) {
    const atual = ultimaVisitaPorPaciente.get(v.Patient_PersonId);
    if (!atual || v.date > atual.date) {
      ultimaVisitaPorPaciente.set(v.Patient_PersonId, v);
    }
  }

  // So convida quem ja completou (ou esta chegando perto de completar) 1
  // mes desde a ultima visita.
  const LIMIAR_DIAS = 25;
  const proximosDoMes = [...ultimaVisitaPorPaciente.values()].filter((v) => {
    const diasDesde = Math.floor((hoje - new Date(v.date)) / (24 * 60 * 60 * 1000));
    return diasDesde >= LIMIAR_DIAS;
  });

  // Remove quem ja tem um agendamento futuro marcado com a Dra. Patricia -
  // esses ja resolveram sozinhos, nao precisa chamar de novo.
  const futuroFim = new Date(hoje.getTime() + DIAS_A_FRENTE_PARA_VERIFICAR_AGENDAMENTO_FUTURO * 24 * 60 * 60 * 1000);
  const agendamentosFuturos = await clinicorp.listAppointmentsInRange({
    from: formatDate(hoje),
    to: formatDate(futuroFim),
  });
  const idsComAgendamentoFuturo = new Set(
    agendamentosFuturos
      .filter((item) => item.Dentist_PersonId === PATRICIA_ID && !item.Canceled && !item.Deleted)
      .map((item) => item.Patient_PersonId)
  );

  const candidatos = proximosDoMes.filter((v) => !idsComAgendamentoFuturo.has(v.Patient_PersonId));

  return candidatos.map((item) => ({
    patientPersonId: item.Patient_PersonId,
    name: item.PatientName,
    phone: normalizePhone(item.MobilePhone),
    lastSeen: item.date.slice(0, 10),
    message: buildInviteMessage(item.PatientName),
  }));
}
