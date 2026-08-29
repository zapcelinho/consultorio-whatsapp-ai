// Script para listar os pacientes agendados com a Dra. Patricia (Ortodontia)
// num dia especifico - o primeiro passo para o lembrete de "dia de Orto".
//
// Como usar:
//   node listar-pacientes-orto.js 2026-08-14

import "dotenv/config";
import * as clinicorp from "./src/clinicorp.js";

const PATRICIA_ID = 5112614079234048; // confirmado via listProfessionals()

async function run() {
  const date = process.argv[2];
  if (!date) {
    console.log("Uso: node listar-pacientes-orto.js YYYY-MM-DD");
    process.exit(1);
  }

  console.log(`Buscando agendamentos de ${date}...`);
  try {
    const items = await clinicorp.listAppointmentsInRange({ from: date, to: date });

    const daPatricia = items.filter((item) => item.Dentist_PersonId === PATRICIA_ID);

    console.log(`\nTotal de itens na agenda do dia: ${items.length}`);
    console.log(`Agendamentos com a Dra. Patricia: ${daPatricia.length}\n`);

    if (daPatricia.length === 0) {
      console.log("Nenhum paciente encontrado para esse dia.");
      return;
    }

    for (const item of daPatricia) {
      console.log(
        `- ${item.fromTime}-${item.toTime}  ${item.PatientName}  (tel: ${item.MobilePhone})`
      );
    }

    console.log("\nDados completos (para conferencia):");
    console.log(JSON.stringify(daPatricia, null, 2));
  } catch (err) {
    if (err.response) {
      console.log(`Erro HTTP ${err.response.status}:`, JSON.stringify(err.response.data));
    } else {
      console.log("Erro de conexao:", err.message);
    }
  }
}

run();
