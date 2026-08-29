// Cancela um agendamento especifico via API - usado aqui para limpar o
// agendamento de teste que foi parar com o profissional errado.
//
// Como usar:
//   node cancelar-agendamento.js 5135168487030785

import "dotenv/config";
import * as clinicorp from "./src/clinicorp.js";

async function run() {
  const appointmentId = process.argv[2];
  if (!appointmentId) {
    console.log("Uso: node cancelar-agendamento.js ID_DO_AGENDAMENTO");
    process.exit(1);
  }

  console.log(`Cancelando agendamento ${appointmentId}...`);
  try {
    const result = await clinicorp.cancelAppointment({ appointmentId });
    console.log("OK! Resposta:", JSON.stringify(result, null, 2));
  } catch (err) {
    console.log("Erro:", err.response?.data || err.message);
  }
}

run();
