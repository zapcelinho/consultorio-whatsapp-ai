// Script exploratorio para ver orcamentos reais e descobrir quais valores
// o campo "Status" pode assumir (aberto, aceito, recusado, etc) - o Swagger
// nao documenta isso, precisamos ver dados reais.
//
// Como usar:
//   node listar-orcamentos.js
// (busca os ultimos 6 meses por padrao)

import "dotenv/config";
import * as clinicorp from "./src/clinicorp.js";

async function run() {
  const hoje = new Date();
  const formatDate = (d) => d.toISOString().slice(0, 10);

  console.log("Buscando orcamentos dos ultimos 6 meses (em janelas de 30 dias, o endpoint nao aceita mais que 31 dias por vez)...\n");

  const todosOrcamentos = [];
  try {
    for (let i = 0; i < 6; i++) {
      const fim = new Date(hoje.getTime() - i * 30 * 24 * 60 * 60 * 1000);
      const inicio = new Date(fim.getTime() - 30 * 24 * 60 * 60 * 1000);
      const from = formatDate(inicio);
      const to = formatDate(fim);
      console.log(`  Buscando ${from} ate ${to}...`);
      const lote = await clinicorp.listEstimates({ from, to });
      todosOrcamentos.push(...lote);
    }

    console.log(`\nTotal de orcamentos encontrados: ${todosOrcamentos.length}\n`);

    const statusEncontrados = new Set();
    for (const e of todosOrcamentos) {
      statusEncontrados.add(e.Status);
    }
    console.log("Valores de Status encontrados:", [...statusEncontrados]);

    console.log("\nPrimeiros 5 orcamentos (para conferencia):");
    console.log(JSON.stringify(todosOrcamentos.slice(0, 5), null, 2));
  } catch (err) {
    console.log("Erro:", err.response?.data || err.message);
  }
}

run();
