// Registra e verifica mensagens recem-enviadas PELO BOT (nao digitadas
// manualmente pela secretaria) - usado pra distinguir o "eco" que a Z-API
// manda de volta (fromMe: true) de uma mensagem que uma pessoa de verdade
// digitou no mesmo numero, e assim NAO duplicar a mensagem do bot no
// historico como se fosse alguem respondendo manualmente.
//
// Guardado em ARQUIVO (nao num Map em memoria) porque o sistema roda em
// DOIS processos separados (src/index.js - o bot - e admin-server.js - o
// painel, usado tambem pra respostas manuais e disparos em massa). Um Map
// em memoria so e visto pelo processo que de fato mandou a mensagem; o
// OUTRO processo (que recebe o webhook de confirmacao da Z-API) nao tinha
// como saber que foi o proprio sistema, e duplicava a mensagem.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "..", "data", "bot-echo.json");

// 3 minutos de folga - o delay de "digitando..." antes do envio de verdade
// pode chegar a ate 15s (ver calcularDelayTyping em whatsapp.js), mas o eco
// "fromMe" que a Z-API manda de volta confirmando o envio pode demorar
// MUITO mais que isso na pratica (rede, fila da Z-API, sincronizacao
// multi-dispositivo do WhatsApp) - ja aconteceu de chegar mais de 45s
// depois do envio real, o que fazia o sistema achar que era uma mensagem
// manual da secretaria e pausar o atendimento sem necessidade (bug real em
// producao, 26/08/2026). O risco de errar pro outro lado (um humano digitar
// o EXATO mesmo texto que o bot, por coincidencia, dentro dessa janela) e
// bem mais raro e bem menos grave do que pausar uma conversa que o bot
// estava conduzindo normalmente - por isso a folga generosa.
const JANELA_ECO_MS = 3 * 60 * 1000;

function loadAll() {
  try {
    return JSON.parse(fs.readFileSync(DATA_PATH, "utf-8"));
  } catch {
    return {};
  }
}

function saveAll(data) {
  fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true });
  fs.writeFileSync(DATA_PATH, JSON.stringify(data, null, 2), "utf-8");
}

export function registrarMensagemDoBot(phone, message) {
  const data = loadAll();
  const agora = Date.now();
  // aproveita pra limpar entradas velhas desse telefone, sem deixar o
  // arquivo crescer sem necessidade
  const lista = (data[phone] || []).filter((m) => agora - m.sentAt < JANELA_ECO_MS);
  lista.push({ text: message, sentAt: agora });
  data[phone] = lista.slice(-5); // so as ultimas 5 por telefone
  saveAll(data);
}

export function foiEnviadoPeloBot(phone, text) {
  const data = loadAll();
  const lista = data[phone];
  if (!lista) return false;
  const agora = Date.now();
  // NAO consome/remove a entrada ao confirmar o eco (chegou a ter essa
  // logica, foi revertida). Se a Z-API, por conta propria, mandar o MESMO
  // webhook de confirmacao duas vezes (bug/instabilidade do lado dela, fora
  // do nosso controle - o nosso webhook ja responde instantaneamente, entao
  // nao e reenvio por timeout nosso), consumir na primeira confirmacao
  // fazia a SEGUNDA nao encontrar mais o registro e ser tratada por engano
  // como mensagem manual - reproduzindo o mesmo bug de duplicacao que
  // essa funcao existe pra evitar. Deixando a entrada ficar ate expirar
  // sozinha pela janela de tempo e mais seguro: o unico "custo" e nao
  // reconhecer um humano digitando por coincidencia o EXATO mesmo texto do
  // bot dentro da janela - bem mais raro e bem menos grave.
  return lista.some((m) => m.text === text && agora - m.sentAt < JANELA_ECO_MS);
}
