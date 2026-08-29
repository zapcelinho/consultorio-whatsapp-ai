// Pausa GLOBAL do bot - liga/desliga o atendimento automatico pra TODAS as
// conversas de uma vez (botao ao lado de Configuracoes no painel). Diferente
// da pausa por conversa (pauseStore.js), que e por telefone.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "..", "data", "global-pause.json");

export function botPausadoGlobalmente() {
  try {
    const data = JSON.parse(fs.readFileSync(DATA_PATH, "utf-8"));
    return !!data.pausado;
  } catch {
    return false;
  }
}

export function definirPausaGlobal(pausado) {
  fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true });
  fs.writeFileSync(DATA_PATH, JSON.stringify({ pausado, at: Date.now() }, null, 2), "utf-8");
}
