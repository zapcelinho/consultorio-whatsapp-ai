// Servidor do painel administrativo - roda separado do servidor do
// WhatsApp (index.js). So para uso local, no seu navegador - nao precisa
// de ngrok nem fica exposto na internet.
//
// Como usar:
//   npm run admin
// Depois abra http://localhost:4001 no navegador.

import "dotenv/config";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { getConfirmList, getInviteList, sendList, countAppointmentsForDates } from "./src/ortoReminders.js";
import { marcarConfirmado } from "./src/ortoConfirmStore.js";
import { reconciliarConversasComLid } from "./src/lidMapStore.js";

// Corrige, uma vez no boot, contatos que ficaram duplicados no painel por
// causa do bug do @lid (ver lidMapStore.js) - mesclando o historico de
// qualquer mapeamento @lid<->telefone real que ja foi aprendido antes
// dessa mesclagem automatica existir.
reconciliarConversasComLid();
import { getOpenEstimatesList } from "./src/estimateReminders.js";
import { pausarConversa, retomarConversa, listarPausadas, resolverAlerta, pausarPorMensagemHumana } from "./src/pauseStore.js";
import { botPausadoGlobalmente, definirPausaGlobal } from "./src/globalPauseStore.js";
import { getDates as getSpecialistDates, addDate as addSpecialistDate, removeDate as removeSpecialistDate, getDatesCombinadas } from "./src/specialistDatesStore.js";
import { getHistory, appendMessage, listConversations, importarHistoricoSeVazio, buscarPorConteudo, removeMessage, resetConversation, marcarConversaVista, marcarNaoLidaManual, esconderConversaDaListaNormal } from "./src/conversationStore.js";
import { sendText, getContactMetadata, listChats, listChatMessages, getInstanceStatus } from "./src/whatsapp.js";
import { getReplySuggestion } from "./src/claude.js";
import { resumoCustos } from "./src/costStore.js";
import { getCachedName, setCachedName } from "./src/contactNamesStore.js";
import { statusCota as statusCotaClinicorp } from "./src/clinicorpRateStore.js";
import { listarPrecos, adicionarPrecoPorDente, adicionarPrecoFixo, removerPreco } from "./src/pricingStore.js";
import { marcarComoSpam, desmarcarComoSpam, ehSpam } from "./src/spamStore.js";
import { limparAlertaMidia, listarAlertasMidia } from "./src/mediaAlertStore.js";
import { iniciarProgresso, atualizarItemProgresso, obterProgresso, limparProgresso, pausarEnvio, retomarEnvio, excluirItem, excluirTodosPendentes } from "./src/bulkSendProgressStore.js";
import { salvarCache, obterCache } from "./src/pulledDataCache.js";
import { criarSessao, sessaoValida, revogarSessao } from "./src/sessionStore.js";
import { timingSafeEqual } from "crypto";
import fs from "fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();
app.set("trust proxy", 1); // Railway fica atras de um proxy - precisa disso pra "secure" cookie funcionar certo
app.use(express.json());

// ---------- Login (protege TODO o painel - paginas e rotas /api) ----------
//
// Senha unica (definida em ADMIN_PASSWORD no Railway), sem usuario/multi-
// conta - simples de proposito, ja que e so a Dra. Stephanie e a
// secretaria usando. O cookie de sessao e HttpOnly (JS nunca acessa),
// assinado por um token aleatorio de 256 bits guardado no servidor (nao no
// cookie), e dura 1 ano - por isso "fica logado" depois do primeiro login,
// sem precisar digitar senha de novo toda vez que abrir o painel.

const COOKIE_NOME = "admin_session";

function lerCookie(req, nome) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const parte of header.split(";")) {
    const [chave, ...resto] = parte.trim().split("=");
    if (chave === nome) return decodeURIComponent(resto.join("="));
  }
  return null;
}

function senhaConfere(digitada) {
  const esperada = process.env.ADMIN_PASSWORD || "";
  if (!esperada) return false; // nunca deixa logar se a senha nao foi configurada
  const a = Buffer.from(String(digitada));
  const b = Buffer.from(esperada);
  // timingSafeEqual exige buffers do mesmo tamanho - se o tamanho ja bate
  // diferente, ja sabemos que ta errado, sem precisar comparar byte a byte
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

const PAGINA_LOGIN = (erro) => `<!DOCTYPE html>
<html lang="pt-BR"><head>
<meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Login - Painel Administrativo</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #1B1C1E; font-family: 'Inter', -apple-system, sans-serif; }
  .box { background: #26272A; border: 1px solid #38393D; border-radius: 16px; padding: 36px 32px; width: 100%; max-width: 340px; }
  h1 { color: #E9EAEC; font-size: 19px; margin: 0 0 4px; }
  p { color: #9A9CA2; font-size: 13px; margin: 0 0 24px; }
  input { width: 100%; padding: 11px 14px; border-radius: 10px; border: 1px solid #38393D; background: #1B1C1E; color: #E9EAEC; font-size: 14px; margin-bottom: 14px; font-family: inherit; }
  input:focus { outline: none; border-color: #4FB3AC; }
  .campo-senha { position: relative; }
  .campo-senha input { padding-right: 44px; margin-bottom: 0; }
  .campo-senha { margin-bottom: 14px; }
  .btn-olho { position: absolute; right: 4px; top: 50%; transform: translateY(-50%); background: none; border: none; cursor: pointer; font-size: 16px; padding: 8px; color: #9A9CA2; line-height: 1; }
  .btn-olho:hover { color: #E9EAEC; }
  button[type="submit"] { width: 100%; padding: 11px; border-radius: 10px; border: none; background: #00a884; color: #0b141a; font-weight: 600; font-size: 14px; cursor: pointer; }
  button[type="submit"]:hover { background: #06cf9c; }
  .erro { color: #E06A52; font-size: 13px; margin: -6px 0 14px; }
</style>
</head><body>
  <form class="box" method="POST" action="/login">
    <h1>Painel Administrativo</h1>
    <p>Consultório Dra. Stephanie</p>
    ${erro ? `<div class="erro">${erro}</div>` : ""}
    <div class="campo-senha">
      <input type="password" name="password" id="campo-senha-input" placeholder="Senha" autofocus required />
      <button type="button" class="btn-olho" id="btn-olho" aria-label="Mostrar senha">👁️</button>
    </div>
    <button type="submit">Entrar</button>
  </form>
  <script>
    document.getElementById("btn-olho").addEventListener("click", () => {
      const campo = document.getElementById("campo-senha-input");
      const mostrando = campo.type === "text";
      campo.type = mostrando ? "password" : "text";
      document.getElementById("btn-olho").textContent = mostrando ? "👁️" : "🙈";
    });
  </script>
</body></html>`;

app.get("/login", (req, res) => {
  res.send(PAGINA_LOGIN(null));
});

// O form de login manda application/x-www-form-urlencoded, nao JSON
app.post("/login", express.urlencoded({ extended: false }), (req, res) => {
  const { password } = req.body;
  if (!senhaConfere(password)) {
    return res.status(401).send(PAGINA_LOGIN("Senha incorreta."));
  }
  const token = criarSessao(req.headers["user-agent"] || "");
  res.cookie(COOKIE_NOME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: req.secure, // true no Railway (https); false so em teste local sem https
    maxAge: 365 * 24 * 60 * 60 * 1000, // 1 ano - "fica logado" depois do primeiro login
    path: "/",
  });
  res.redirect("/");
});

app.post("/logout", (req, res) => {
  const token = lerCookie(req, COOKIE_NOME);
  if (token) revogarSessao(token);
  res.clearCookie(COOKIE_NOME, { path: "/" });
  res.redirect("/login");
});

// Bloqueia TUDO que vier depois disso (paginas estaticas e rotas /api) se
// nao tiver uma sessao valida - so /login e /logout (acima) ficam de fora.
app.use((req, res, next) => {
  const token = lerCookie(req, COOKIE_NOME);
  if (sessaoValida(token)) return next();
  if (req.path.startsWith("/api/")) {
    return res.status(401).json({ error: "Nao autenticado" });
  }
  return res.redirect("/login");
});

app.use(express.static(path.join(__dirname, "public")));

// ---------- Previews (puxados da Clinicorp so quando pedido - ver
// pulledDataCache.js. Ficam guardados ate o usuario mandar atualizar, nao
// expiram sozinhos nem se perdem num deploy/reinicio do servidor.) ----------

app.get("/api/confirmar", async (req, res) => {
  try {
    const date = req.query.date;
    if (!date) return res.status(400).json({ error: "Informe a data (?date=YYYY-MM-DD)" });
    const chave = `confirmar:${date}`;
    if (req.query.forcar !== "1") {
      const cache = obterCache(chave);
      if (cache) return res.json({ list: cache.dados, atualizadoEm: cache.atualizadoEm });
    }
    const list = await getConfirmList(date);
    salvarCache(chave, list);
    res.json({ list, atualizadoEm: Date.now() });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/convite", async (req, res) => {
  try {
    const chave = "convite";
    if (req.query.forcar !== "1") {
      const cache = obterCache(chave);
      if (cache) return res.json({ list: cache.dados, atualizadoEm: cache.atualizadoEm });
    }
    const list = await getInviteList(3);
    salvarCache(chave, list);
    res.json({ list, atualizadoEm: Date.now() });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// Checa se a instancia Z-API esta de fato conectada ao WhatsApp agora - o
// painel usa isso pra mostrar um aviso bem visivel quando a sessao cair
// (nesse caso, as mensagens PARAM de ser entregues de verdade, mesmo que
// alguma chamada ainda retorne sem erro).
app.get("/api/status-whatsapp", async (req, res) => {
  try {
    const status = await getInstanceStatus();
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err.response?.data?.error || err.message });
  }
});

app.get("/api/orcamentos", async (req, res) => {
  try {
    const chave = "orcamentos";
    if (req.query.forcar !== "1") {
      const cache = obterCache(chave);
      if (cache) return res.json({ list: cache.dados, atualizadoEm: cache.atualizadoEm });
    }
    const list = await getOpenEstimatesList(3);
    salvarCache(chave, list);
    res.json({ list, atualizadoEm: Date.now() });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// ---------- Envio: recebe do navegador exatamente os itens marcados/editados ----------
// (o preview e o envio agora sao desacoplados - o painel manda so o que foi
// selecionado e com o texto ja editado pelo usuario, em vez do servidor
// recalcular tudo de novo. Isso garante que o que a pessoa viu e aprovou e
// exatamente o que sai.)

function validarItensParaEnvio(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error("Nenhum item selecionado para envio.");
  }
  for (const item of items) {
    if (!item.phone || !item.message) {
      throw new Error("Item invalido - faltando telefone ou mensagem.");
    }
  }
}

app.post("/api/enviar", async (req, res) => {
  try {
    const { items } = req.body;
    validarItensParaEnvio(items);
    iniciarProgresso(items);

    // Responde JA, sem esperar o disparo terminar. Um lote com varias
    // pausas anti-bloqueio (ate 150s cada) pode levar minutos - o proxy do
    // Railway tem um limite de tempo pra resposta HTTP e derruba a conexao
    // antes disso, fazendo o navegador receber um texto de erro
    // ("upstream error") em vez de JSON. O front-end ja acompanha o
    // progresso de verdade via /api/enviar/progresso (polling), entao nao
    // precisa esperar aqui - o envio continua rodando no servidor mesmo
    // depois dessa resposta.
    res.json({ ok: true, iniciado: items.length });

    sendList(items, (indice, patch) => atualizarItemProgresso(indice, patch))
      .then((resultados) => {
        // Se algum item enviado era uma confirmacao de "dia de Orto" (tem
        // ortoDate + patientPersonId), grava no store que ja foi
        // confirmado e atualiza o cache dessa data ja salvo em disco -
        // assim, ao reabrir o painel (ou de outro dispositivo), o
        // paciente ja aparece como "Enviado" em vez de parecer que nada
        // foi mandado.
        for (const r of resultados) {
          if (r.status === "enviado" && r.ortoDate && r.patientPersonId) {
            marcarConfirmado(r.ortoDate, r.patientPersonId);
            const chaveCache = `confirmar:${r.ortoDate}`;
            const cacheAtual = obterCache(chaveCache);
            if (cacheAtual) {
              const dadosAtualizados = cacheAtual.dados.map((it) =>
                it.patientPersonId === r.patientPersonId ? { ...it, status: "enviado" } : it
              );
              salvarCache(chaveCache, dadosAtualizados);
            }
          }
        }
      })
      .catch((err) => {
        console.error("Erro durante envio em segundo plano:", err);
      });
  } catch (err) {
    console.error(err);
    res.status(400).json({ error: err.message });
  }
});

// Progresso ao vivo do disparo em andamento (ou do ultimo, ate a
// autolimpeza) - o painel faz polling nisso enquanto uma lista esta sendo
// enviada, pra mostrar o status de cada item em tempo real.
app.get("/api/enviar/progresso", (req, res) => {
  res.json({ progresso: obterProgresso() });
});

app.post("/api/enviar/progresso/limpar", (req, res) => {
  limparProgresso();
  res.json({ ok: true });
});

// Pausar/retomar/cancelar o disparo em andamento - o bulkSender.js confere
// esse estado a cada item e durante as pausas anti-spam, entao tem efeito
// quase imediato.
app.post("/api/enviar/pausar", (req, res) => {
  pausarEnvio();
  res.json({ ok: true });
});

app.post("/api/enviar/retomar", (req, res) => {
  retomarEnvio();
  res.json({ ok: true });
});

app.post("/api/enviar/cancelar", (req, res) => {
  const { indice } = req.body;
  if (typeof indice === "number") {
    excluirItem(indice);
  } else {
    excluirTodosPendentes();
  }
  res.json({ ok: true });
});

// ---------- Pausas ----------

function lerClinicConfig() {
  const raw = fs.readFileSync(path.join(__dirname, "config", "clinic.json"), "utf-8");
  return JSON.parse(raw);
}

app.get("/api/especialista-datas", async (req, res) => {
  try {
    const forcar = req.query.forcar === "1";
    const clinic = lerClinicConfig();
    const especialistas = await Promise.all(
      (clinic.specialistRules || []).map(async (r) => {
        const manuais = getSpecialistDates(r.professionalName);
        const { dates: combinadas, atualizadoEm } = await getDatesCombinadas(r.professionalName, r.dentistPersonId, forcar);
        const automaticas = combinadas.filter((d) => !manuais.includes(d));
        return {
          professionalName: r.professionalName,
          specialty: r.specialty,
          dates: combinadas, // manuais + automaticas, combinadas e ordenadas
          datesManual: manuais, // so essas podem ser removidas pelo botao x
          datesAuto: automaticas, // vieram da Clinicorp, so leitura
          atualizadoEm, // quando a parte automatica foi buscada na Clinicorp pela ultima vez
        };
      })
    );
    res.json({ especialistas });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/especialista-datas/adicionar", (req, res) => {
  const { professionalName, date } = req.body;
  if (!professionalName || !date) return res.status(400).json({ error: "Informe profissional e data" });
  const dates = addSpecialistDate(professionalName, date);
  res.json({ dates });
});

app.post("/api/especialista-datas/remover", (req, res) => {
  const { professionalName, date } = req.body;
  if (!professionalName || !date) return res.status(400).json({ error: "Informe profissional e data" });
  const dates = removeSpecialistDate(professionalName, date);
  res.json({ dates });
});

// Conta quantos pacientes ja estao agendados com a Dra. Patricia em cada
// data - 1 requisicao a Clinicorp por data, so quando pedido explicitamente
// (nao roda sozinho ao carregar a tela, pra nao gastar cota a toa).
app.post("/api/especialista-datas/contagem", async (req, res) => {
  try {
    const { dates } = req.body;
    if (!Array.isArray(dates) || dates.length === 0) {
      return res.status(400).json({ error: "Informe as datas" });
    }
    const contagens = await countAppointmentsForDates(dates);
    res.json({ contagens });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/pausados", (req, res) => {
  res.json({ pausados: listarPausadas() });
});

// ---------- Pausa GLOBAL do bot (botao ao lado de Configuracoes) ----------

app.get("/api/pausa-global", (req, res) => {
  res.json({ pausado: botPausadoGlobalmente() });
});

app.post("/api/pausa-global", (req, res) => {
  const { pausado } = req.body;
  definirPausaGlobal(!!pausado);
  res.json({ ok: true, pausado: !!pausado });
});

// ---------- Alertas laranja (midia recebida - audio/foto/video/documento/figurinha) ----------

app.get("/api/alertas-midia", (req, res) => {
  res.json({ alertas: listarAlertasMidia() });
});

app.post("/api/alertas-midia/dispensar", (req, res) => {
  const { phone } = req.body;
  if (!phone) return res.status(400).json({ error: "Informe o telefone" });
  limparAlertaMidia(phone);
  res.json({ ok: true });
});

app.post("/api/pausar", (req, res) => {
  const { phone, minutos } = req.body;
  if (!phone) return res.status(400).json({ error: "Informe o telefone" });
  pausarConversa(phone, minutos || 30, "manual (painel)");
  res.json({ ok: true });
});

app.post("/api/retomar", (req, res) => {
  const { phone } = req.body;
  if (!phone) return res.status(400).json({ error: "Informe o telefone" });
  retomarConversa(phone);
  res.json({ ok: true });
});

// Marca/desmarca um numero como spam (propaganda ou numero pessoal de
// alguem da equipe) - o bot para de responder automaticamente esse numero
// enquanto estiver marcado.
app.post("/api/spam/marcar", (req, res) => {
  const { phone } = req.body;
  if (!phone) return res.status(400).json({ error: "Informe o telefone" });
  marcarComoSpam(phone);
  res.json({ ok: true });
});

app.post("/api/spam/desmarcar", (req, res) => {
  const { phone } = req.body;
  if (!phone) return res.status(400).json({ error: "Informe o telefone" });
  desmarcarComoSpam(phone);
  res.json({ ok: true });
});

// ---------- Conversas (ver historico e responder manualmente pelo painel) ----------

// Busca o nome do contato na Z-API (nome salvo na agenda do WhatsApp da
// clinica) e guarda em cache. Roda "em segundo plano" - o chamador nao
// espera essa promise, entao nunca atrasa a resposta da lista de conversas.
async function atualizarNomeContatoEmSegundoPlano(phone) {
  try {
    const meta = await getContactMetadata(phone);
    const nome = (meta && (meta.name || meta.short)) || null;
    if (nome) setCachedName(phone, nome);
  } catch (err) {
    console.error(`[contatos] erro ao buscar nome de ${phone}:`, err.response?.data || err.message);
  }
}

// Junta cada conversa com nome do contato, status de pausa e alerta - usado
// tanto pela lista normal quanto pela busca, pra nao duplicar essa logica.
// Combina os dois tipos de alerta (vermelho tem prioridade sobre laranja
// se os dois existirem ao mesmo tempo, o que e raro) num unico campo
// "corAlerta" + "alertaVisto", pro painel nao precisar cruzar duas fontes.
function enriquecerConversas(lista) {
  const pausas = listarPausadas();
  const pausadasPorTelefone = new Map(pausas.map((p) => [p.phone, p.until]));
  const vermelhoPorTelefone = new Map(pausas.filter((p) => p.precisaAtencao).map((p) => [p.phone, p.visto]));
  const laranjaPorTelefone = new Map(listarAlertasMidia().map((a) => [a.phone, a.visto]));

  return lista.map((c) => {
    const nomeContato = getCachedName(c.phone);
    if (!nomeContato) atualizarNomeContatoEmSegundoPlano(c.phone); // nao aguarda

    let corAlerta = null;
    let alertaVisto = false;
    if (vermelhoPorTelefone.has(c.phone)) {
      corAlerta = "vermelho";
      alertaVisto = vermelhoPorTelefone.get(c.phone);
    } else if (laranjaPorTelefone.has(c.phone)) {
      corAlerta = "laranja";
      alertaVisto = laranjaPorTelefone.get(c.phone);
    }

    return {
      ...c,
      nomeContato,
      pausada: pausadasPorTelefone.has(c.phone),
      pausadaAte: pausadasPorTelefone.get(c.phone) || null,
      corAlerta,
      alertaVisto,
      spam: ehSpam(c.phone),
    };
  });
}

app.get("/api/conversas", (req, res) => {
  try {
    res.json({ conversas: enriquecerConversas(listConversations()) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Busca por nome do contato/telefone OU por texto dentro de qualquer
// mensagem das conversas - como a busca de verdade do WhatsApp. Quando o
// termo bate so pelo conteudo (nao pelo nome), troca o preview mostrado
// pela mensagem que realmente bateu, em vez da ultima mensagem da conversa.
app.get("/api/conversas/buscar", (req, res) => {
  try {
    const termo = (req.query.q || "").trim();
    if (!termo) return res.json({ conversas: enriquecerConversas(listConversations()) });

    const termoLower = termo.toLowerCase();
    const matchesConteudo = new Map(buscarPorConteudo(termo).map((r) => [r.phone, r.mensagem]));

    const resultado = enriquecerConversas(listConversations())
      .filter((c) => {
        const nomeExibido = (c.nomeContato || c.phone).toLowerCase();
        return nomeExibido.includes(termoLower) || c.phone.includes(termo) || matchesConteudo.has(c.phone);
      })
      .map((c) => {
        const nomeExibido = (c.nomeContato || c.phone).toLowerCase();
        const bateuPeloNome = nomeExibido.includes(termoLower) || c.phone.includes(termo);
        const mensagemQueBateu = matchesConteudo.get(c.phone);
        if (bateuPeloNome || !mensagemQueBateu) return c; // mantem o preview normal (ultima mensagem)
        // bateu so pelo conteudo - troca o preview pela mensagem que bateu
        return {
          ...c,
          lastMessage: mensagemQueBateu.content,
          lastRole: mensagemQueBateu.role,
          lastHuman: !!mensagemQueBateu.human,
          lastAt: mensagemQueBateu.at,
        };
      })
      .sort((a, b) => b.lastAt - a.lastAt);

    res.json({ conversas: resultado });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Abrir a conversa marca que a secretaria VIU essa conversa agora (usado
// pra contagem de mensagens nao lidas, tipo WhatsApp) - mas NAO tira mais
// o destaque cheio (retangulo) de alerta vermelho/laranja sozinho: esse
// destaque so sai quando o botao "Resolvido" e clicado de proposito (ver
// /api/alertas/resolver), mesmo que a conversa ja tenha sido aberta/vista.
app.get("/api/conversa/:phone", (req, res) => {
  try {
    marcarConversaVista(req.params.phone);
    res.json({ historico: getHistory(req.params.phone) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Resolve de vez o(s) alerta(s) de uma conversa (vermelho e/ou laranja,
// tira os dois se os dois existirem) - botao "Resolvido" no painel, ao
// lado de "Retomar bot". NAO mexe na pausa do bot em si.
app.post("/api/alertas/resolver", (req, res) => {
  const { phone } = req.body;
  if (!phone) return res.status(400).json({ error: "Informe o telefone" });
  resolverAlerta(phone);
  limparAlertaMidia(phone);
  res.json({ ok: true });
});

// Exclui uma ou mais conversas - usado pelo modo de selecao no painel (uma
// so ou varias de uma vez, ex: "selecionar todas") e pelo menu de contexto
// (clique direito > Excluir). NAO afeta o WhatsApp de verdade - so os
// dados locais do painel.
//
// Comportamento diferente pra contato marcado como SPAM: em vez de apagar
// o historico de verdade, so ESCONDE da lista "Todas" - a conversa
// continua aparecendo na lista "Spam" normalmente, e volta a aparecer em
// "Todas" sozinha se a pessoa mandar mensagem de novo (ate ser excluida de
// novo). Contato NAO spam: exclusao de verdade, como sempre foi.
app.post("/api/conversas/excluir", (req, res) => {
  try {
    const { phones } = req.body;
    if (!Array.isArray(phones) || phones.length === 0) {
      return res.status(400).json({ error: "Informe ao menos um telefone" });
    }
    for (const phone of phones) {
      if (ehSpam(phone)) {
        esconderConversaDaListaNormal(phone);
      } else {
        resetConversation(phone);
        retomarConversa(phone);
        desmarcarComoSpam(phone);
        limparAlertaMidia(phone);
      }
    }
    res.json({ ok: true, excluidas: phones.length });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// Marca uma ou mais conversas como LIDAS de uma vez (usado pelo modo de
// selecao no painel, botao "Marcar como lida (N)") - mesma logica de
// "abrir a conversa" (marcarConversaVista), so que sem precisar abrir cada
// uma. Tambem limpa a marcacao manual de "nao lida" (ver abaixo), se tinha.
app.post("/api/conversas/marcar-lida", (req, res) => {
  try {
    const { phones } = req.body;
    if (!Array.isArray(phones) || phones.length === 0) {
      return res.status(400).json({ error: "Informe ao menos um telefone" });
    }
    for (const phone of phones) marcarConversaVista(phone);
    res.json({ ok: true, marcadas: phones.length });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// Forca uma conversa a aparecer como NAO LIDA (bolinha verde, sem numero) -
// usado pelo menu de contexto (clique direito > "Marcar como nao lida").
// Enquanto nao chegar mensagem nova do paciente, so a bolinha aparece; se
// chegar mensagem nova, o numero normal de nao lidas assume sozinho (ver
// naoLidaForcada em conversationStore.js).
app.post("/api/conversas/marcar-nao-lida", (req, res) => {
  try {
    const { phone } = req.body;
    if (!phone) return res.status(400).json({ error: "Informe o telefone" });
    marcarNaoLidaManual(phone);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// Exclui UMA mensagem especifica do historico local (botao de excluir no
// painel). Isso NAO desfaz uma mensagem ja entregue no WhatsApp de verdade
// (nao existe "apagar pra todos" pela API da Z-API aqui) - so remove do
// registro/historico que o bot usa como contexto e que o painel exibe.
app.post("/api/mensagem/excluir", (req, res) => {
  try {
    const { phone, id } = req.body;
    if (!phone || !id) return res.status(400).json({ error: "Informe telefone e id da mensagem" });
    const removida = removeMessage(phone, id);
    if (!removida) return res.status(404).json({ error: "Mensagem nao encontrada" });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// Envia uma resposta manual pro paciente (secretaria/dentista respondendo
// direto pelo painel) e pausa o atendimento automatico por 30min, pra o
// bot nao "atropelar" a resposta manual na proxima mensagem do paciente.
app.post("/api/responder", async (req, res) => {
  try {
    const { phone, message } = req.body;
    if (!phone || !message || !message.trim()) {
      return res.status(400).json({ error: "Informe telefone e mensagem" });
    }
    await sendText(phone, message);
    // IMPORTANTE: decide a duracao da pausa OLHANDO o historico ANTES de
    // anexar essa mensagem (senao ela mesma apareceria como "ultima
    // mensagem" e o calculo erraria sempre pro lado da pausa longa).
    const duracao = pausarPorMensagemHumana(phone, "atendimento manual via painel");
    appendMessage(phone, { role: "assistant", content: message, human: true });
    limparAlertaMidia(phone); // ja foi visto/atendido, o alerta laranja nao faz mais sentido
    res.json({ ok: true, pausadoPor: duracao });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// Gera um RASCUNHO de resposta com o Claude, pra ajudar quem esta
// respondendo manualmente numa pergunta dificil. So sugere - nao envia
// nada. Cada chamada aqui usa a API da Anthropic (gera custo por clique).
app.post("/api/sugerir-resposta", async (req, res) => {
  try {
    const { phone } = req.body;
    if (!phone) return res.status(400).json({ error: "Informe o telefone" });
    const sugestao = await getReplySuggestion(phone);
    res.json({ sugestao });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// Custo estimado (baseado nos tokens reais de cada chamada ao Claude) -
// NAO substitui a fatura oficial da Anthropic, mas da uma boa nocao de
// quanto esse projeto especifico esta gastando, direto no painel.
app.get("/api/custos", (req, res) => {
  try {
    res.json(resumoCustos());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Quantas requisicoes ja foram feitas a Clinicorp na ultima hora (janela
// deslizante), do limite de 25/h do plano padrao deles.
app.get("/api/limite-clinicorp", (req, res) => {
  try {
    res.json(statusCotaClinicorp());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Converte um timestamp que pode vir em segundos ou milissegundos (a
// documentacao da Z-API mostra exemplos em segundos, tipo "1619461666")
// para milissegundos, que e o formato que o resto do sistema usa.
function timestampParaMs(bruto) {
  const numero = Number(bruto);
  if (!Number.isFinite(numero) || numero <= 0) return Date.now();
  return numero < 10_000_000_000 ? numero * 1000 : numero;
}

// Puxa o historico real das conversas direto do WhatsApp conectado (via
// Z-API) pra popular o painel - util depois de uma perda de dados, ou pra
// comecar a usar o sistema ja com o contexto das conversas que existiam
// antes dele. So preenche conversas que AINDA NAO TEM historico local -
// nunca sobrescreve uma conversa que ja esta rodando ao vivo no painel.
app.post("/api/importar-historico", async (req, res) => {
  try {
    const chats = await listChats();
    const resultado = { importadas: 0, jaTinhamHistorico: 0, semMensagensDeTexto: 0, erros: 0, detalhesErros: [] };

    for (const chat of chats || []) {
      const phone = chat.phone;
      if (!phone || chat.isGroup) continue; // pula grupos

      try {
        const mensagens = await listChatMessages(phone);
        const parsed = (mensagens || [])
          .map((m) => {
            const texto =
              m.text?.message ?? m.buttonsResponseMessage?.message ?? m.listResponseMessage?.message ?? null;
            if (!texto) return null;
            return {
              role: m.fromMe ? "assistant" : "user",
              content: texto,
              at: timestampParaMs(m.momment ?? m.timestamp ?? m.t),
            };
          })
          .filter(Boolean)
          .sort((a, b) => a.at - b.at);

        if (parsed.length === 0) {
          resultado.semMensagensDeTexto++;
          continue;
        }

        const importou = importarHistoricoSeVazio(phone, parsed);
        if (importou) resultado.importadas++;
        else resultado.jaTinhamHistorico++;
      } catch (err) {
        // Mostra o erro de verdade (status HTTP + corpo da resposta da
        // Z-API, quando existir) - "8 com erro" sozinho nao dizia SE era
        // permissao, endpoint errado, numero mal formatado, etc. Guarda so
        // os primeiros 5 detalhados pra nao virar um popup gigante.
        const detalhe = err.response
          ? `HTTP ${err.response.status}: ${JSON.stringify(err.response.data)}`
          : err.message;
        console.error(`[importar-historico] erro no chat ${phone}:`, detalhe);
        resultado.erros++;
        if (resultado.detalhesErros.length < 5) {
          resultado.detalhesErros.push({ phone, erro: detalhe });
        }
      }
    }

    res.json(resultado);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// ---------- Tabela de valores (usada pelo agente pra responder sobre precos) ----------

app.get("/api/precos", (req, res) => {
  try {
    res.json(listarPrecos());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/precos/por-dente", (req, res) => {
  try {
    const { nome, precoPorDente, notas } = req.body;
    if (!nome || !precoPorDente) return res.status(400).json({ error: "Informe nome e preço por dente" });
    res.json(adicionarPrecoPorDente({ nome, precoPorDente, notas }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/precos/fixo", (req, res) => {
  try {
    const { nome, preco, notas } = req.body;
    if (!nome || !preco) return res.status(400).json({ error: "Informe nome e preço" });
    res.json(adicionarPrecoFixo({ nome, preco, notas }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/precos/remover", (req, res) => {
  try {
    const { tipo, id } = req.body;
    if (!tipo || !id) return res.status(400).json({ error: "Informe tipo e id" });
    res.json(removerPreco(tipo, id));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const port = process.env.ADMIN_PORT || 4001;
app.listen(port, () => {
  console.log(`Painel administrativo rodando em http://localhost:${port}`);
});
