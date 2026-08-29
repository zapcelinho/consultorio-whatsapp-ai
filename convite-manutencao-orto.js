// Convida pacientes que ja completaram (ou estao perto de completar) 1 mes
// desde a ultima manutencao com a Dra. Patricia, e ainda nao tem novo
// agendamento marcado. Para o mesmo fluxo com interface visual, use:
// npm run admin
//
// Como usar:
//   node convite-manutencao-orto.js          (simula, nao envia)
//   node convite-manutencao-orto.js --send   (envia de verdade)

import "dotenv/config";
import { getInviteList, sendList } from "./src/ortoReminders.js";

async function run() {
  const shouldSend = process.argv.includes("--send");

  console.log("Buscando pacientes da Dra. Patricia nos ultimos 3 meses, verificando quem precisa de convite...");
  const list = await getInviteList(3);

  if (list.length === 0) {
    console.log("\nNinguem precisa de convite no momento.");
    return;
  }

  console.log(`\n${list.length} paciente(s) encontrado(s).\n`);
  console.log(
    shouldSend
      ? "MODO ENVIO REAL - as mensagens serao enviadas de verdade!\n"
      : "MODO SIMULACAO - nada sera enviado (use --send para enviar de verdade)\n"
  );

  for (const item of list) {
    console.log(`Para: ${item.name} (${item.phone}) - ultimo atendimento: ${item.lastSeen}`);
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
