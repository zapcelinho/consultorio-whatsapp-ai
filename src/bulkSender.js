// Logica compartilhada de envio de mensagens em massa, com protecoes
// anti-spam (pausas variadas, limite por execucao, pausar/retomar e
// exclusao de itens em tempo real). Usado por qualquer funcionalidade que
// precise mandar mensagem para varios pacientes de uma vez (lembretes de
// Orto, avisos de orcamento em aberto, etc).
//
// TEMPOS BASEADOS EM PESQUISA (agosto/2026): pra numeros conectados via
// WhatsApp Web (nao a API oficial do Meta - que e o caso do Z-API), o
// consenso entre guias de anti-ban e o proprio Z-API e usar atrasos
// aleatorios de 25 a 90 segundos entre mensagens, e uma pausa de 5 a 10
// minutos a cada 10-15 mensagens - isso imita o ritmo de uma pessoa
// digitando aos poucos, em vez de um padrao robotico. O algoritmo do
// WhatsApp detecta PADRAO, nao so volume: mesmo poucas dezenas de
// mensagens podem gerar restricao se forem rapidas demais ou para
// contatos que nunca responderam. Numeros com bastante tempo de uso normal
// (meses) resistem mais que numeros novos. NENHUM tempo e 100% garantido -
// isso reduz o risco, nao elimina.
import { sendText } from "./whatsapp.js";
import { obterControle, obterProgresso } from "./bulkSendProgressStore.js";
import { appendMessage } from "./conversationStore.js";
import { pausarPorMensagemHumana } from "./pauseStore.js";

function pausaAleatoriaSegundos() {
  return 25 + Math.random() * 65; // entre 25 e 90 segundos
}

// A cada X mensagens, faz uma pausa bem mais longa - imita uma pessoa
// parando pra fazer outra coisa antes de continuar.
const MENSAGENS_ANTES_DE_PAUSA_LONGA = 10;
function pausaLongaSegundos() {
  return 300 + Math.random() * 300; // entre 5 e 10 minutos
}

// Limite de seguranca por execucao - listas maiores que isso devem ser
// enviadas em dias/horarios diferentes, nao de uma vez so. Ajuste com
// cautela; valores altos aumentam bastante o risco de bloqueio do numero.
const LIMITE_MENSAGENS_POR_ENVIO = 20;

// True se ESSE item especifico (pelo indice na lista original) foi
// excluido pelo usuario no painel enquanto ainda estava "aguardando".
function itemFoiExcluido(indice) {
  const progresso = obterProgresso();
  return !!(progresso && progresso.itens[indice] && progresso.itens[indice].status === "excluido");
}

// Fica bloqueado enquanto o disparo estiver pausado, verificando a cada
// 1.5s se foi retomado - da efeito quase imediato ao clicar em
// "Pausar"/"Retomar" no painel, em vez de so no fim do item ou da pausa.
async function bloquearEnquantoPausado() {
  while (obterControle().pausado) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
}

// Espera "segundosTotais" segundos (a pausa anti-spam entre mensagens),
// verificando a cada 2s se o disparo foi pausado (o tempo fica congelado
// enquanto pausado) OU se o PROXIMO item da lista foi excluido nesse
// meio-tempo - nesse ultimo caso, nao faz sentido continuar esperando pra
// mandar algo que nao vai ser enviado, entao a espera para na hora.
async function esperarComControle(segundosTotais, indiceProximo) {
  let restante = segundosTotais;
  while (restante > 0) {
    if (indiceProximo != null && itemFoiExcluido(indiceProximo)) return;
    if (obterControle().pausado) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      continue;
    }
    const passo = Math.min(2, restante);
    await new Promise((resolve) => setTimeout(resolve, passo * 1000));
    restante -= passo;
  }
}

// Envia as mensagens de uma lista de itens no formato { phone, message, ... },
// com pausa aleatoria entre cada envio (e pausas mais longas periodicamente).
// Retorna o resultado de cada um ("status": "enviado" | "erro" | "excluido").
//
// "onProgress(indice, patch)" e opcional - se passado, e chamado a cada
// mudanca de status de um item (antes de enviar e depois do resultado),
// pra quem chamou poder acompanhar em tempo real (ver admin-server.js +
// bulkSendProgressStore.js).
export async function sendList(list, onProgress) {
  if (list.length > LIMITE_MENSAGENS_POR_ENVIO) {
    throw new Error(
      `Lista com ${list.length} mensagens excede o limite de seguranca de ` +
      `${LIMITE_MENSAGENS_POR_ENVIO} por execucao. Envie em lotes menores, ` +
      `em dias/horarios diferentes, para reduzir o risco de bloqueio do numero.`
    );
  }

  const resultados = [];
  for (let i = 0; i < list.length; i++) {
    await bloquearEnquantoPausado();

    // O usuario excluiu esse item especifico no painel enquanto ele ainda
    // estava aguardando - pula sem enviar e sem gastar a pausa anti-spam
    // (nada foi de fato mandado pro paciente).
    if (itemFoiExcluido(i)) {
      resultados.push({ ...list[i], status: "excluido" });
      continue;
    }

    const item = list[i];
    onProgress?.(i, { status: "enviando" });
    try {
      await sendText(item.phone, item.message);
      // IMPORTANTE: decide a pausa OLHANDO o historico ANTES de anexar essa
      // mensagem (senao ela mesma contaria como "ultima mensagem"). Um
      // disparo em massa (lembrete, aviso de orcamento, etc) e sempre a
      // secretaria tomando a iniciativa - sem isso, o bot podia responder
      // um paciente que so estava reagindo a um lembrete que a clinica
      // mandou, atropelando a comunicacao.
      pausarPorMensagemHumana(item.phone, "disparo em massa");
      appendMessage(item.phone, { role: "assistant", content: item.message, human: true });
      resultados.push({ ...item, status: "enviado" });
      onProgress?.(i, { status: "enviado", enviadoEm: Date.now() });
    } catch (err) {
      const erro = err.response?.data?.message || err.message;
      resultados.push({ ...item, status: "erro", erro });
      onProgress?.(i, { status: "erro", erro });
    }

    const isUltimo = i === list.length - 1;
    if (!isUltimo) {
      const deveFazerPausaLonga = (i + 1) % MENSAGENS_ANTES_DE_PAUSA_LONGA === 0;
      const segundos = deveFazerPausaLonga ? pausaLongaSegundos() : pausaAleatoriaSegundos();
      await esperarComControle(segundos, i + 1);
    }
  }
  return resultados;
}
