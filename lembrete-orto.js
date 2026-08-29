// Envia lembretes de "dia de Orto" via WhatsApp (linha de comando).
// Para o mesmo fluxo com interface visual, use: npm run admin
//
// Como usar:
//   node lembrete-orto.js 2026-08-14          (simula, nao envia)
//   node lembrete-orto.js 2026-08-14 --send   (envia de verdade)

import "dotenv/config";
import { getConfirmList, sendList } from "./src/ortoReminders.js";

async function run() {
  const date = process.argv[2];
  const shouldSend = process.argv.includes("--send");

  if (!date) {
    console.log("Uso: node lembrete-orto.js YYYY-MM-DD [--send]");
    process.exit(1);
  }

  console.log(`Buscando agendamentos de ${date} com a Dra. Patricia...`);
  const list = await getConfirmList(date);

  if (list.length === 0) {
    console.log("Nenhum paciente encontrado para esse dia. Nada a fazer.");
    return;
  }

  console.log(`\n${list.length} paciente(s) encontrado(s).\n`);
  console.log(
    shouldSend
      ? "MODO ENVIO REAL - as mensagens serao enviadas de verdade!\n"
      : "MODO SIMULACAO - nada sera enviado (use --send para enviar de verdade)\n"
  );

  for (const item of list) {
    console.log(`Para: ${item.name} (${item.phone})`);
    console.log(`Mensagem: ${item.message}`);
    console.log("---");
  }

  if (shouldSend) {
    console.log("\nEnviando...");
    const resultados = await sendList(list);
    for (const r of resultados) {
      console.log(`${r.name}: ${r.status}${r.erro ? " - " + r.erro : ""}`);
    }
  }

  console.log("\nConcluido.");
}

run();
