// Testa o endpoint de metadados de contato da Z-API, para descobrir se ele
// retorna o nome salvo na agenda do celular conectado.
//
// Como usar:
//   node test-zapi-contact.js 5513999999999
// (use um numero que voce ja tenha salvo na sua agenda, com um nome
// diferente do nome de perfil do WhatsApp da pessoa, para testar direito)

import "dotenv/config";
import { getContactMetadata } from "./src/whatsapp.js";

async function run() {
  const phone = process.argv[2];
  if (!phone) {
    console.log("Uso: node test-zapi-contact.js NUMERO_COM_CODIGO_DO_PAIS");
    process.exit(1);
  }

  console.log(`Buscando metadados do contato ${phone}...\n`);
  try {
    const data = await getContactMetadata(phone);
    console.log("Resposta completa:");
    console.log(JSON.stringify(data, null, 2));
  } catch (err) {
    console.log("Erro:", err.response?.data || err.message);
  }
}

run();
