import axios from "axios";
import { registrarRequisicao } from "./clinicorpRateStore.js";

// Base confirmada no Swagger (sistema.clinicorp.com/api-docs):
//   https://api.clinicorp.com/rest/v1
//
// Autenticacao confirmada: HTTP Basic Auth, usando "Usuario API" + "Token API"
// da tela Configuracoes > Acesso Externo e Integracoes > Integracao via API.
//
// IMPORTANTE: os nomes dos endpoints abaixo sao os REAIS, confirmados no
// Swagger e testados via "Try it out". Os poucos que ainda tem TODO sao os
// que faltou conferir o schema exato de parametros.
//
// Limite de requisicoes: 25/hora no plano padrao (da pra pedir upgrade pra
// 100/h). Por isso o cache() abaixo para dados que quase nao mudam.

const {
  CLINICORP_BASE_URL, // deve ser "https://api.clinicorp.com"
  CLINICORP_API_USER, // "Usuario API" da tela Integracao via API
  CLINICORP_API_TOKEN, // "Token API" da mesma tela
  CLINICORP_SUBSCRIBER_ID,
  // Como a clinica normalmente so tem uma unidade, fixamos o ID dela aqui
  // (veio de listBusinesses(): "Dra. Stephanie Begliomini", id 66243979987217408)
  CLINICORP_DEFAULT_BUSINESS_ID,
  // Codigo do link de Agendamento Online - achado na URL
  // agenda.link/online_scheduling/82588
  CLINICORP_CODE_LINK,
} = process.env;

const API_PREFIX = "/rest/v1";

// A tela "Integracao via API" do Clinicorp mostra "Usuario API" + "Token API",
// que e o padrao classico de HTTP Basic Auth (usuario:senha em Base64).
// TODO: confirmar isso na documentacao oficial (link "documentacao da API"
// dentro da propria tela) - se nao for Basic Auth, ajustar aqui.
function getAuthHeader() {
  const credentials = Buffer.from(`${CLINICORP_API_USER}:${CLINICORP_API_TOKEN}`).toString("base64");
  return `Basic ${credentials}`;
}

async function clinicorpRequest(method, path, params) {
  const isGet = method === "GET";
  registrarRequisicao(); // conta pra cota de 25/h - so chamadas reais, cache nao passa por aqui
  const response = await axios.request({
    method,
    url: `${CLINICORP_BASE_URL}${API_PREFIX}${path}`,
    params: isGet ? params : undefined,
    data: isGet ? undefined : params,
    headers: {
      Authorization: getAuthHeader(),
      "Content-Type": "application/json",
    },
  });
  return response.data;
}

// ---------- Cache simples para dados que quase nunca mudam ----------
// IMPORTANTE: a API do Clinicorp tem limite de 25 requisicoes/hora (padrao).
// Profissionais, clinicas, cadeiras e procedimentos raramente mudam durante
// o dia, entao cacheamos por um tempo em vez de consultar a cada mensagem.

const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutos
const cache = new Map();

async function cached(key, fetchFn) {
  const entry = cache.get(key);
  const now = Date.now();
  if (entry && now - entry.timestamp < CACHE_TTL_MS) {
    return entry.value;
  }
  const value = await fetchFn();
  cache.set(key, { value, timestamp: now });
  return value;
}

// ---------- Grupo / Assinante ----------

// Lista os assinantes vinculados a essa conta - util para descobrir o
// subscriber_id real (a tela de configuracoes da Clinicorp nao deixa isso
// claro, esse endpoint e mais confiavel).
export async function listSubscribers() {
  return clinicorpRequest("GET", "/group/list_subscribers", {});
}

// ---------- Orcamentos ----------

// Lista orcamentos das clinicas num periodo, com status, profissional,
// valor e lista de procedimentos. Confirmado no Swagger - GET /estimates/list
// ATENCAO: nao aceita intervalos maiores que 31 dias - use listEstimatesInRange
// para periodos maiores.
export async function listEstimates({ from, to, clinicId }) {
  return clinicorpRequest("GET", "/estimates/list", {
    subscriber_id: CLINICORP_SUBSCRIBER_ID,
    from,
    to,
    clinic_id: clinicId,
  });
}

// Busca orcamentos num periodo, dividindo em janelas de 30 dias (o
// endpoint /estimates/list nao aceita intervalos maiores que 31 dias).
export async function listEstimatesInRange(monthsBack = 3) {
  const hoje = new Date();
  const formatDate = (d) => d.toISOString().slice(0, 10);
  const todos = [];
  for (let i = 0; i < monthsBack; i++) {
    const fim = new Date(hoje.getTime() - i * 30 * 24 * 60 * 60 * 1000);
    const inicio = new Date(fim.getTime() - 30 * 24 * 60 * 60 * 1000);
    const lote = await listEstimates({ from: formatDate(inicio), to: formatDate(fim) });
    todos.push(...lote);
  }
  return todos;
}

export async function listProfessionals() {
  return cached("professionals", () =>
    clinicorpRequest("GET", "/professional/list_all_professionals", {
      subscriber_id: CLINICORP_SUBSCRIBER_ID,
    })
  );
}

export async function listProcedures() {
  return cached("procedures", () =>
    clinicorpRequest("GET", "/procedures/list", {
      subscriber_id: CLINICORP_SUBSCRIBER_ID,
    })
  );
}

// ---------- Disponibilidade ----------

// Lista os dias com horario disponivel num periodo.
// Assim como get_avaliable_times_calendar, tambem precisa do code_link.
// TODO: confirmar nomes exatos dos demais parametros no Swagger.
export async function getAvailableDays({ professionalId, dateFrom, dateTo, codeLink }) {
  return clinicorpRequest("GET", "/appointment/get_avaliable_days", {
    subscriber_id: CLINICORP_SUBSCRIBER_ID,
    professionalId,
    dateFrom,
    dateTo,
    code_link: codeLink || CLINICORP_CODE_LINK,
  });
}

// Lista os horarios disponiveis num dia especifico.
// Confirmado no Swagger - GET /appointment/get_avaliable_times_calendar
// Retorna algo como:
//   [{ From: "9:00", To: "10:00", DayWeek: 1, BusinessId: 123456789, ProfessionalId: 2345512 }]
//
// O parametro "code_link" e o codigo do link de Agendamento Online -
// achado na URL do link publico (Configuracoes > Acessar Clinicas >
// Agendamento Online), ex: agenda.link/online_scheduling/82588 -> "82588"
// "code_link" e o codigo do link de Agendamento Online - normalmente cobre
// a clinica toda (varios profissionais), entao o retorno traz horarios de
// QUALQUER um deles. Se "dentistPersonId" for informado, filtra so os
// horarios daquele profissional especifico - CRITICO pra especialistas tipo
// a Dra. Patricia: sem esse filtro, o bot podia oferecer um horario livre
// de OUTRO profissional como se fosse dela, mesmo ela estando ocupada
// naquele horario.
export async function getAvailableTimes({ date, codeLink, dentistPersonId }) {
  const resultado = await clinicorpRequest("GET", "/appointment/get_avaliable_times_calendar", {
    subscriber_id: CLINICORP_SUBSCRIBER_ID,
    date,
    code_link: codeLink || CLINICORP_CODE_LINK,
  });
  if (dentistPersonId && Array.isArray(resultado)) {
    return resultado.filter((item) => Number(item.ProfessionalId) === Number(dentistPersonId));
  }
  return resultado;
}

function paraMinutos(horaStr) {
  const [h, m] = String(horaStr || "0:0").split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

// Verifica se um horario (HH:MM) cai DENTRO do expediente do consultorio
// NUM DIA ESPECIFICO (a data sendo consultada, nao necessariamente hoje).
// Mesmas regras de horarioAtualSaoPaulo/dentroDoHorarioDeFuncionamento em
// claude.js (seg-sex 9h-18h, sab 9h-14h, fechado domingo), mas aplicadas a
// uma data/hora ARBITRARIA vinda da Clinicorp, nao ao momento atual.
//
// Existe pra garantir NO CODIGO que o bot nunca sequer veja, quanto mais
// mencione pro paciente, um horario que a Clinicorp devolveu como "livre"
// mas que na pratica cai fora do expediente (ex: 18h15 quando o
// consultorio fecha as 18h) - ja aconteceu de o bot dizer "o horario mais
// proximo e as 18h15, mas isso ja passa do nosso horario de funcionamento",
// o que nao faz sentido nenhum: se nao da pra agendar, nao tem por que
// mencionar. Calcula o dia da semana a partir da DATA em si (sem depender
// do fuso do servidor, usando UTC puro so pra achar o dia da semana - a
// data e um dia de calendario, nao um instante especifico).
export function horarioDentroDoExpediente(dataIso, horaStr) {
  if (!dataIso || !horaStr) return true; // sem dado suficiente pra decidir - nao bloqueia
  const [ano, mes, dia] = String(dataIso).split("-").map(Number);
  if (!ano || !mes || !dia) return true;
  const diaSemana = new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay(); // 0=domingo .. 6=sabado
  const minutos = paraMinutos(horaStr);
  if (diaSemana === 0) return false; // fechado aos domingos
  if (diaSemana === 6) return minutos >= 9 * 60 && minutos < 14 * 60; // sabado: 9h-14h
  return minutos >= 9 * 60 && minutos < 18 * 60; // segunda a sexta: 9h-18h
}

// Reduz uma lista de horarios disponiveis para SO o horario exato pedido
// (se estiver livre) ou, no maximo, um antes e um depois - nunca a lista
// inteira do dia. Feito NO CODIGO, nao so por instrucao no prompt: confiar
// so na IA pra "resumir" a lista ja falhou repetidas vezes (ela recebia a
// lista inteira e as vezes repassava tudo pro paciente mesmo assim). Sem
// receber a lista inteira, ela fisicamente nao tem como fazer isso de novo.
//
// "dataIso" (opcional, mas SEMPRE passado pelo executeTool em claude.js) e
// usado pra filtrar fora, ANTES de qualquer outra coisa, qualquer horario
// que caia fora do expediente daquele dia especifico - ver
// horarioDentroDoExpediente acima.
export function horarioMaisProximo(horarios, horarioDesejado, dataIso) {
  if (!Array.isArray(horarios)) return horarios;

  const horariosValidos = dataIso
    ? horarios.filter((h) => horarioDentroDoExpediente(dataIso, h.From))
    : horarios;

  if (!horarioDesejado || horariosValidos.length === 0) {
    return horariosValidos;
  }
  const alvo = paraMinutos(horarioDesejado);
  const exato = horariosValidos.find((h) => paraMinutos(h.From) === alvo);
  if (exato) return [exato];

  const antes = [...horariosValidos]
    .filter((h) => paraMinutos(h.From) < alvo)
    .sort((a, b) => paraMinutos(b.From) - paraMinutos(a.From))[0];
  const depois = [...horariosValidos]
    .filter((h) => paraMinutos(h.From) > alvo)
    .sort((a, b) => paraMinutos(a.From) - paraMinutos(b.From))[0];

  return [antes, depois].filter(Boolean);
}

// ---------- Pacientes ----------

// Busca um paciente. Confirmado no Swagger (GET /patient/get): so existe
// UM campo de telefone - "Phone" - que cobre tanto celular quanto fixo
// (nao existe "MobilePhone" separado, apesar do nome sugerir isso).
export async function getPatient({ patientId, phone, name, documentId, email }) {
  return clinicorpRequest("GET", "/patient/get", {
    subscriber_id: CLINICORP_SUBSCRIBER_ID,
    PatientId: patientId,
    Name: name,
    OtherDocumentId: documentId,
    Phone: phone,
    Email: email,
  });
}

// Gera variacoes plausiveis de um numero de telefone (com e sem o codigo
// do pais "55"), ja que os cadastros de pacientes na Clinicorp tem
// formatos inconsistentes - alguns tem 55, outros nao, alguns tem "+".
// Tira o codigo do pais "55" do telefone, se tiver - a Clinicorp espera
// so DDD + numero (ex: "13999999999"), sem o "55" na frente. Se mandar com
// o 55, ela erroneamente interpreta os 2 primeiros digitos como se fossem
// o DDD, cadastrando o telefone errado.
export function normalizarTelefoneParaClinicorp(phone) {
  const digits = (phone || "").replace(/\D/g, "");
  if (digits.startsWith("55") && digits.length > 11) {
    return digits.slice(2);
  }
  return digits;
}

// Gera variacoes plausiveis de um numero de telefone - os cadastros de
// pacientes na Clinicorp tem formatos MUITO inconsistentes: alguns so
// digitos, alguns com codigo do pais, alguns formatados com parenteses no
// DDD e traco antes dos ultimos 4 digitos (o jeito que a maioria das
// pessoas digita/salva um numero de celular no Brasil). A busca da
// Clinicorp parece exigir bater com o formato EXATO salvo, entao tentamos
// varios formatos plausiveis do mesmo numero, nessa ordem, ate achar:
//   5513997057460, 13997057460, +5513997057460, +55 (13)997057460,
//   (13)99705-7460, (13) 99705-7460, 13 99705-7460, 13-99705-7460,
//   1399705-7460
function gerarVariantesTelefone(phoneOriginal) {
  const digits = (phoneOriginal || "").replace(/\D/g, ""); // so numeros
  const comPais = digits.startsWith("55") && digits.length > 11 ? digits : `55${digits}`;
  const semPais = digits.startsWith("55") && digits.length > 11 ? digits.slice(2) : digits;

  const variantes = new Set([digits, comPais, semPais, `+${comPais}`]);

  // Formatos com pontuacao, a partir do numero LOCAL (sem o 55) - so faz
  // sentido pra numero de celular (11 digitos: DDD + 9 digitos) ou fixo
  // antigo (10 digitos: DDD + 8 digitos).
  if (semPais.length === 11 || semPais.length === 10) {
    const ddd = semPais.slice(0, 2);
    const resto = semPais.slice(2); // 9 ou 8 digitos
    const restoComTraco = resto.length === 9
      ? `${resto.slice(0, 5)}-${resto.slice(5)}`
      : `${resto.slice(0, 4)}-${resto.slice(4)}`;

    variantes.add(`(${ddd})${resto}`);
    variantes.add(`(${ddd}) ${resto}`);
    variantes.add(`(${ddd})${restoComTraco}`);
    variantes.add(`(${ddd}) ${restoComTraco}`);
    variantes.add(`${ddd} ${restoComTraco}`);
    variantes.add(`${ddd}-${restoComTraco}`);
    variantes.add(`${ddd}${restoComTraco}`);
    variantes.add(`+55 (${ddd})${resto}`);
    variantes.add(`+55 (${ddd}) ${restoComTraco}`);
  }

  return [...variantes];
}

// Busca um paciente SO por telefone, tentando todas as variacoes de
// formato plausiveis (ver gerarVariantesTelefone). Loga quando nao acha
// nada, com as variantes tentadas, pra facilitar diagnostico se acontecer
// de um paciente que JA tem cadastro nao ser encontrado.

// Busca um paciente por telefone tentando as variacoes plausiveis (com e
// sem "55", com/sem formatacao), ja que os cadastros na Clinicorp nao
// seguem um padrao unico. Retorna assim que achar um resultado, ou lista
// vazia se nenhuma variacao encontrar nada.
//
// IMPORTANTE (confirmado no Swagger oficial - GET /patient/get): so existe
// UM campo de telefone na API, "Phone", que cobre tanto celular quanto
// fixo. Um "MobilePhone" separado NAO existe nesse endpoint - usar esse
// nome de campo fazia a Clinicorp ignorar o parametro (por nao reconhecer)
// e responder como se nenhum identificador tivesse sido enviado, mesmo com
// o telefone certo mandado.
export async function findPatientByPhoneVariants(phone) {
  const variantes = gerarVariantesTelefone(phone);
  // So existe UM campo de telefone na API (Phone - ver getPatient acima),
  // entao um unico loop basta. Cada tentativa tem seu proprio try/catch -
  // se uma variante der erro, isso NAO pode abortar a busca inteira; tem
  // que continuar tentando as outras.
  const erros = [];

  for (const variante of variantes) {
    try {
      const resultado = await getPatient({ phone: variante });
      if (Array.isArray(resultado) && resultado.length > 0) return resultado;
    } catch (err) {
      erros.push(`Phone="${variante}": ${err.response?.data?.Message || err.message}`);
    }
  }

  console.log(`[clinicorp] paciente NAO encontrado por telefone - variantes tentadas: ${variantes.join(", ")}`);
  if (erros.length > 0) {
    console.log(`[clinicorp] erros durante a busca por telefone (${erros.length}/${variantes.length} tentativas com erro):\n${erros.join("\n")}`);
  }
  return [];
}

// Cria um novo cadastro de paciente.
// Confirmado no Swagger - POST /patient/create
export async function createPatient({
  name,
  birthDate, // formato YYYY-MM-DD
  sex, // "M" ou "F"
  email,
  mobilePhone,
  documentId, // CPF, como numero
  otherDocumentId,
  notes,
  ignoreSameName = "N",
  ignoreSameDoc = "N",
}) {
  return clinicorpRequest("POST", "/patient/create", {
    subscriber_id: CLINICORP_SUBSCRIBER_ID,
    Name: name,
    BirthDate: birthDate,
    Sex: sex,
    Email: email,
    MobilePhone: mobilePhone,
    DocumentId: documentId,
    OtherDocumentId: otherDocumentId,
    Notes: notes,
    IgnoreSameName: ignoreSameName,
    IgnoreSameDoc: ignoreSameDoc,
  });
}

export async function listPatientAppointments({ patientId }) {
  return clinicorpRequest("GET", "/patient/list_appointments", {
    subscriber_id: CLINICORP_SUBSCRIBER_ID,
    PatientId: patientId,
  });
}

// Lista os agendamentos futuros de um paciente especifico, ja simplificados
// (so os campos uteis, para nao gastar tokens desnecessarios mandando pro
// Claude). Usa o endpoint appointment/list (ja confirmado e testado) em vez
// do patient/list_appointments (nunca testado).
export async function listUpcomingAppointmentsForPatient(patientId, diasAFrente = 180) {
  const hoje = new Date();
  const futuro = new Date(hoje.getTime() + diasAFrente * 24 * 60 * 60 * 1000);
  const formatDate = (d) => d.toISOString().slice(0, 10);

  const items = await listAppointmentsInRange({
    from: formatDate(hoje),
    to: formatDate(futuro),
    patientId,
  });

  return items
    .filter((item) => !item.Canceled && !item.Deleted)
    .map((item) => ({
      appointmentId: item.id,
      date: item.date.slice(0, 10),
      fromTime: item.fromTime,
      toTime: item.toTime,
      dentistPersonId: item.Dentist_PersonId,
      description: item.CategoryDescription || item.Procedures || null,
    }));
}

// ---------- Agenda geral (todos os pacientes, nao so um) ----------

// Lista os itens da agenda (agendamentos de pacientes, e opcionalmente
// compromissos/eventos) num periodo. Confirmado no Swagger -
// GET /appointment/list
//
// Cada item retornado inclui Dentist_PersonId, PatientName, MobilePhone,
// date, fromTime, toTime - ideal para filtrar por profissional (ex: achar
// todos os pacientes agendados com a Dra. Patricia num dia especifico, para
// mandar lembretes de "dia de Orto").
export async function listAppointmentsInRange({
  from, // formato YYYY-MM-DD
  to, // formato YYYY-MM-DD
  businessId,
  patientId,
  includeAssigns,
  includeCanceled,
  includeDeleted,
}) {
  return clinicorpRequest("GET", "/appointment/list", {
    subscriber_id: CLINICORP_SUBSCRIBER_ID,
    from,
    to,
    businessId,
    patientId,
    includeAssigns,
    includeCanceled,
    includeDeleted,
  });
}

// Retorna as datas (formato YYYY-MM-DD) que tem pelo menos um agendamento
// (nao cancelado, nao deletado) com um profissional especifico, num
// periodo futuro - usado pra descobrir automaticamente em quais dias um
// especialista (ex: Dra. Patricia, dia de Orto) realmente vai atender, sem
// precisar cadastrar isso manualmente no painel toda vez.
export async function listFutureDatesWithAppointments(dentistPersonId, diasAFrente = 60) {
  const hoje = new Date();
  const futuro = new Date(hoje.getTime() + diasAFrente * 24 * 60 * 60 * 1000);
  const fmt = (d) => d.toISOString().slice(0, 10);
  const items = await listAppointmentsInRange({ from: fmt(hoje), to: fmt(futuro) });
  const datas = new Set();
  for (const item of items || []) {
    if (item.Dentist_PersonId === dentistPersonId && !item.Canceled && !item.Deleted && item.date) {
      datas.add(String(item.date).slice(0, 10));
    }
  }
  return [...datas].sort();
}

// ---------- Agendamentos ----------

// Cria um agendamento via API para um paciente ja cadastrado.
// Confirmado no Swagger - POST /appointment/create_appointment_by_api
//
// IMPORTANTE: esta clinica agenda por PROFISSIONAL, nao por cadeira fisica -
// confirmado observando agendamentos reais, onde ScheduleToId sempre e igual
// ao Dentist_PersonId, com ScheduleToType "PROFESSIONAL". Por isso o
// scheduleToId e preenchido automaticamente com o dentistPersonId, e nunca
// precisamos consultar listChairs().
export async function createAppointment({
  patientPersonId,
  patientName,
  mobilePhone,
  email,
  date, // ISO 8601 completo, ex: "2025-04-12T03:00:00.000Z"
  fromTime, // "HH:MM"
  toTime, // "HH:MM"
  clinicBusinessId,
  dentistPersonId,
  procedures, // string, ex: "Limpeza, Obturacao"
  categoryColor,
  categoryDescription,
}) {
  return clinicorpRequest("POST", "/appointment/create_appointment_by_api", {
    Patient_PersonId: Number(patientPersonId),
    PatientName: patientName,
    MobilePhone: mobilePhone,
    Email: email,
    fromTime,
    toTime,
    date,
    Clinic_BusinessId: Number(clinicBusinessId),
    // Tentativa 3: so Dentist_PersonId, SEM ScheduleToId/ScheduleToType.
    // A API rejeitou tanto "so ScheduleToId" (Not Found) quanto "os dois
    // juntos" (conflito Cadeira x Profissional). O sistema provavelmente
    // preenche o ScheduleToId sozinho quando agenda por profissional -
    // por isso os registros existentes mostram ScheduleToId=Dentist_PersonId
    // (foi o proprio sistema que preencheu assim, nao quem criou o
    // agendamento).
    Dentist_PersonId: Number(dentistPersonId),
    Procedures: procedures,
    CategoryColor: categoryColor,
    CategoryDescription: categoryDescription,
  });
}

// Lista as cadeiras/consultorios de uma clinica - necessario para
// ScheduleToId ao criar um agendamento.
// Confirmado no Swagger - exige o Clinic_BusinessId (ver listBusinesses).
export async function listChairs({ businessId } = {}) {
  const resolvedBusinessId = businessId || CLINICORP_DEFAULT_BUSINESS_ID;
  return cached(`chairs:${resolvedBusinessId}`, () =>
    clinicorpRequest("GET", "/business/list_chairs", {
      subscriber_id: CLINICORP_SUBSCRIBER_ID,
      Clinic_BusinessId: resolvedBusinessId,
    })
  );
}

// Lista as clinicas do assinante - necessario para Clinic_BusinessId.
export async function listBusinesses() {
  return cached("businesses", () =>
    clinicorpRequest("GET", "/business/list", {
      subscriber_id: CLINICORP_SUBSCRIBER_ID,
    })
  );
}

export async function getAppointment({ appointmentId }) {
  return clinicorpRequest("GET", "/appointment/get_appointment", {
    subscriber_id: CLINICORP_SUBSCRIBER_ID,
    appointmentId,
  });
}

export async function confirmAppointment({ appointmentId }) {
  return clinicorpRequest("POST", "/appointment/confirm_appointment", {
    subscriber_id: CLINICORP_SUBSCRIBER_ID,
    appointmentId,
  });
}

export async function cancelAppointment({ appointmentId }) {
  return clinicorpRequest("POST", "/appointment/cancel_appointment", {
    subscriber_id: CLINICORP_SUBSCRIBER_ID,
    id: Number(appointmentId),
  });
}
