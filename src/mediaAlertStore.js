// Alertas "laranja" - paciente mandou algo que o bot nao consegue ler
// (audio, foto, video, documento ou figurinha). Isso e SEPARADO do
// mecanismo de pausa/alerta vermelho (pauseStore.js): mandar uma foto nao
// deve travar o bot de continuar respondendo o resto da conversa em texto
// normalmente - so serve pra avisar a secretaria que tem uma midia
// esperando ser vista direto no WhatsApp de verdade.
//
// Salvo em ARQUIVO (data/media-alerts.json), pelo mesmo motivo de sempre:
// o bot (src/index.js) e o painel (admin-server.js) rodam em processos
// separados, com memoria isolada.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "..", "data", "media-alerts.json");

function loadAll() {
  try {
    const raw = fs.readFileSync(DATA_PATH, "utf-8");
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function saveAll(data) {
  fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true });
  fs.writeFileSync(DATA_PATH, JSON.stringify(data, null, 2), "utf-8");
}

// Mesmo modelo de 3 estados do alerta vermelho (ver pauseStore.js):
// nao visto -> visto (sendo resolvido) -> resolvido (removido de vez).

// Registra/atualiza o alerta pendente de um telefone (um so por telefone -
// se mandar varias midias antes de alguem ver, so guarda a mais recente e
// volta pra "nao visto").
export function registrarAlertaMidia(phone, tipo) {
  const data = loadAll();
  data[phone] = { tipo, at: Date.now(), visto: false };
  saveAll(data);
}

// Passa pro estado "visto" (sendo resolvido) - usado quando a secretaria
// abre a conversa no painel. Nao remove o alerta, so tira o destaque cheio.
export function marcarAlertaMidiaVisto(phone) {
  const data = loadAll();
  if (data[phone] && !data[phone].visto) {
    data[phone].visto = true;
    saveAll(data);
  }
}

// Resolve de vez (remove o alerta) - usado pelo botao "Resolvido", ou
// quando a secretaria responde manualmente pelo painel/WhatsApp (ver
// index.js e admin-server.js).
export function limparAlertaMidia(phone) {
  const data = loadAll();
  if (!(phone in data)) return false;
  delete data[phone];
  saveAll(data);
  return true;
}

export function listarAlertasMidia() {
  const data = loadAll();
  return Object.entries(data)
    .map(([phone, info]) => ({ phone, tipo: info.tipo, at: info.at, visto: !!info.visto }))
    .sort((a, b) => b.at - a.at);
}
