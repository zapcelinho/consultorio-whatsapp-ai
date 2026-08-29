// Script isolado so para testar a autenticacao e os endpoints da Clinicorp,
// sem precisar do WhatsApp/Claude rodando junto.
//
// Como usar:
//   1. Preencha o .env com CLINICORP_API_USER, CLINICORP_API_TOKEN e
//      CLINICORP_SUBSCRIBER_ID (se ja souber; se nao souber, deixe em
//      branco mesmo - o erro que voltar ja ajuda a confirmar a autenticacao)
//   2. Rode: node test-clinicorp.js

import "dotenv/config";
import * as clinicorp from "./src/clinicorp.js";

async function run() {
  console.log("Testando listSubscribers() (procurando o subscriber_id real)...");
  try {
    const subscribers = await clinicorp.listSubscribers();
    console.log("OK! Resposta:", JSON.stringify(subscribers, null, 2));
  } catch (err) {
    logError(err);
  }

  console.log("\nTestando listProfessionals()...");
  try {
    const professionals = await clinicorp.listProfessionals();
    console.log("OK! Resposta:", JSON.stringify(professionals, null, 2));
  } catch (err) {
    logError(err);
  }

  // Testa get_avaliable_times_calendar para varios dias, pra ver se a
  // Dra. Patricia (ortodontia) aparece em algum deles alem da Stephanie.
  // ATENCAO: a API da Clinicorp tem limite de 25 requisicoes/hora - por isso
  // testamos so 14 dias aqui (mais as ~4 chamadas dos testes acima, fica
  // dentro do limite com folga).
  console.log("\nTestando getPatient() com telefone real conhecido...");
  try {
    const patient = await clinicorp.getPatient({ phone: "13988221547" });
    console.log("OK! Resposta:", JSON.stringify(patient, null, 2));
  } catch (err) {
    logError(err);
  }

  console.log("\nTestando findPatientByPhoneVariants() (tenta com e sem o 55)...");
  const numeroParaTestar = process.argv[2];
  if (numeroParaTestar) {
    try {
      const patient = await clinicorp.findPatientByPhoneVariants(numeroParaTestar);
      console.log(`Resultado para "${numeroParaTestar}":`, JSON.stringify(patient, null, 2));
    } catch (err) {
      logError(err);
    }
  } else {
    console.log("(pulei esse teste - passe um numero como argumento: node test-clinicorp.js 5513999999999)");
  }

  console.log("\nTestando listChairs()...");
  try {
    const chairs = await clinicorp.listChairs();
    console.log("OK! Resposta:", JSON.stringify(chairs, null, 2));
  } catch (err) {
    logError(err);
  }

  console.log("\nTestando getAvailableTimes() para os proximos 14 dias (procurando a Dra. Patricia)...");
  const professionalsSeen = new Map(); // ProfessionalId -> [datas em que aparece]
  for (let i = 1; i <= 14; i++) {
    const date = new Date(Date.now() + i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    try {
      const times = await clinicorp.getAvailableTimes({ date });
      const idsNoDia = new Set(times.map((t) => t.ProfessionalId));
      for (const id of idsNoDia) {
        if (!professionalsSeen.has(id)) professionalsSeen.set(id, []);
        professionalsSeen.get(id).push(date);
      }
    } catch (err) {
      console.log(`  ${date}: erro -`, err.response?.data?.Message || err.message);
    }
  }
  console.log("\nResumo - profissionais encontrados e as datas em que tem horario:");
  for (const [id, datas] of professionalsSeen) {
    console.log(`  ProfessionalId ${id}: ${datas.length} dia(s) -`, datas.join(", "));
  }
}

function logError(err) {
  if (err.response) {
    // O servidor respondeu, mas com erro - isso e informacao valiosa!
    console.log(`Erro HTTP ${err.response.status}:`, JSON.stringify(err.response.data));
    if (err.response.status === 401 || err.response.status === 403) {
      console.log("-> Provavelmente a autenticacao (Usuario/Token API) esta errada ou o formato nao e Basic Auth.");
    } else if (err.response.status === 400) {
      console.log("-> Provavelmente falta ou esta errado algum parametro, como o subscriber_id.");
    }
  } else {
    console.log("Erro de conexao (sem resposta do servidor):", err.message);
  }
}

run();
