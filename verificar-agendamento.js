// Verifica todos os itens da agenda de um dia especifico, direto da API
// da Clinicorp (sem depender da interface visual, que pode ter cache).
//
// Como usar:
//   node verificar-agendamento.js 2026-08-13

import "dotenv/config";
import * as clinicorp from "./src/clinicorp.js";

async function run() {
  const date = process.argv[2];
  if (!date) {
    console.log("Uso: node verificar-agendamento.js YYYY-MM-DD");
    process.exit(1);
  }

  console.log(`Buscando TODOS os itens da agenda em ${date} (todos os profissionais)...\n`);
  try {
    const items = await clinicorp.listAppointmentsInRange({
      from: date,
      to: date,
      includeCanceled: "X",
      includeDeleted: "X",
    });
    console.log(`Total de itens encontrados: ${items.length}\n`);
    for (const item of items) {
      console.log(
        `- ${item.fromTime}-${item.toTime} | ${item.PatientName || "(sem nome)"} | ` +
        `Dentist_PersonId: ${item.Dentist_PersonId} | Cancelado: ${item.Canceled || "nao"} | ` +
        `Excluido: ${item.Deleted || "nao"} | id: ${item.id}`
      );
    }
    if (items.length === 0) {
      console.log("NENHUM item encontrado nesse dia - o agendamento pode nao ter sido salvo de verdade.");
    }
  } catch (err) {
    console.log("Erro:", err.response?.data || err.message);
  }
}

run();
