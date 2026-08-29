// Avisa pacientes com orcamento em aberto (Status "OPEN" na Clinicorp),
// perguntando se querem agendar (linha de comando). Para o mesmo fluxo com
// interface visual, use: npm run admin
//
// Como usar:
//   node avisar-orcamento-aberto.js          (simula, nao envia)
//   node avisar-orcamento-aberto.js --send   (envia de verdade)

import "dotenv/config";
import { getOpenEstimatesList, sendList } from "./src/estimateReminders.js";

async function run() {
  const shouldSend = process.argv.includes("--send");

  console.log("Buscando orcamentos em aberto dos ultimos 3 meses...");
  const list = await getOpenEstimatesList(3);

  if (list.length === 0) {
    console.log("\nNenhum orcamento em aberto encontrado.");
    return;
  }

  console.log(`\n${list.length} orcamento(s) em aberto encontrado(s).\n`);
  console.log(
    shouldSend
      ? "MODO ENVIO REAL - as mensagens serao enviadas de verdade!\n"
      : "MODO SIMULACAO - nada sera enviado (use --send para enviar de verdade)\n"
  );

  for (const item of list) {
    console.log(`Para: ${item.name} (${item.phone}) - procedimentos: ${item.procedimentos.join(", ") || "(nao especificado)"} - valor: R$ ${item.valor}`);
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
