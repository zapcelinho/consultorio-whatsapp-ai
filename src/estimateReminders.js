// Encontra pacientes com orcamentos EM ABERTO (Status "OPEN" na Clinicorp)
// que ainda nao agendaram o procedimento, e monta mensagens perguntando se
// eles querem marcar - sempre passando pelo painel para aprovacao antes de
// enviar de verdade.

import * as clinicorp from "./clinicorp.js";
export { sendList } from "./bulkSender.js";

function normalizePhone(raw) {
  const digits = (raw || "").replace(/\D/g, "");
  if (digits.startsWith("55") && digits.length >= 12) return digits;
  return `55${digits}`;
}

// Deixa o nome do procedimento mais humano: tira o codigo numerico da
// frente (ex: "0510 - Raspagem e Profilaxia" -> "Raspagem e Profilaxia") e
// simplifica alguns termos tecnicos comuns por versoes mais faceis de
// entender para o paciente.
const SIMPLIFICACOES = [
  [/restaura[cç][aã]o de resina fotopolimeriz[aá]vel[^,]*/gi, "restauração"],
  [/tratamento endod[oô]ntico[^,]*/gi, "tratamento de canal"],
  [/retratamento endod[oô]ntico[^,]*/gi, "retratamento de canal"],
  [/raspagem e profilaxia/gi, "Limpeza (Raspagem)"],
  [/exodontia/gi, "extração de dente"],
  [/\bppr\b/gi, "Prótese Parcial Removível"],
  [/manuten[cç][aã]o de aparelho ortod[oô]ntico/gi, "manutenção do aparelho"],
  [/aparelho ortod[oô]ntico fixo[^,]*/gi, "aparelho fixo"],
];

function humanizarProcedimento(nome) {
  if (!nome) return nome;
  let limpo = nome.replace(/^\s*[\d.]{2,10}\s*[-–]\s*/, "").trim();
  // Remove qualquer anotacao tecnica entre parenteses no final do nome
  // (ex: "(com fundicao)", "(Artglass/Solidex)", "(por elemento)") - deixa
  // a mensagem mais simples para o paciente. Faz isso ANTES das
  // substituicoes especificas abaixo, para o dicionario de plural bater
  // certinho depois.
  limpo = limpo.replace(/\s*\([^)]*\)\s*$/, "").trim();
  for (const [padrao, substituto] of SIMPLIFICACOES) {
    limpo = limpo.replace(padrao, substituto);
  }
  return limpo.trim();
}

// Plurais conhecidos para os termos humanizados (o portugues tem muita
// excecao, entao mapeamos os casos que realmente aparecem aqui em vez de
// tentar um pluralizador genérico).
const PLURAIS = {
  "restauração": "restaurações",
  "tratamento de canal": "tratamentos de canal",
  "retratamento de canal": "retratamentos de canal",
  "limpeza (raspagem)": "limpezas (raspagem)",
  "extração de dente": "extrações de dente",
  "manutenção do aparelho": "manutenções do aparelho",
  "aparelho fixo": "aparelhos fixos",
  "prótese parcial removível": "próteses parciais removíveis",
};

function pluralizarSimples(nome) {
  const encontrado = PLURAIS[nome.toLowerCase()];
  if (encontrado) return encontrado;
  // fallback simples para nomes que nao estao no dicionario acima
  if (/[aeiouáéíóú]$/i.test(nome)) return nome + "s";
  return nome + "es";
}

// Quando o mesmo procedimento aparece varias vezes no orcamento (ex: 3
// restauracoes em dentes diferentes), junta num so item tipo "algumas
// restauracoes" em vez de repetir o nome 3 vezes seguidas na mensagem.
function consolidarProcedimentos(lista) {
  const contagem = new Map();
  for (const nome of lista) {
    contagem.set(nome, (contagem.get(nome) || 0) + 1);
  }
  const resultado = [];
  for (const [nome, count] of contagem) {
    if (count <= 1) {
      resultado.push(nome);
    } else {
      resultado.push(`algumas ${pluralizarSimples(nome)}`);
    }
  }
  return resultado;
}

const SAUDACOES = ["Oi", "Olá", "Oi, tudo bem?", "Olá, tudo bem?", "E aí", "Oii"];
const FECHAMENTOS = [
  "Se quiser marcar, e so responder aqui com o melhor dia para voce.",
  "Qualquer coisa e so me chamar por aqui para agendarmos.",
  "Me avise se quiser marcar, e ja vejo os horarios disponiveis.",
  "Se ja resolveu de outra forma, pode desconsiderar essa mensagem :)",
];
// Linha promocional opcional - EDITE aqui se a condicao mudar, ou apague
// se nao tiver nenhuma promocao ativa no momento. Lembre-se: isso vai pro
// paciente de verdade, entao so deixe ativo quando a condicao for real.
const CONDICAO_ESPECIAL = "Estamos com condições especiais essa semana para esse procedimento - vale a pena aproveitar! 💙";

function pickRandom(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function buildEstimateMessage(patientName, procedimentos, valor) {
  const firstName = patientName.trim().split(" ")[0];
  const saudacao = pickRandom(SAUDACOES);
  const fechamento = pickRandom(FECHAMENTOS);
  const listaProcedimentos = procedimentos.length > 0
    ? procedimentos.join(", ")
    : "o tratamento que conversamos";
  const corpo = pickRandom([
    `Vimos aqui que voce ficou com um orcamento em aberto para ${listaProcedimentos}. Ficou alguma duvida ou quer que a gente agende?`,
    `Notamos que tem um orcamento pendente em seu nome para ${listaProcedimentos}. Quer marcar para fazer?`,
    `Passando para saber se voce ainda tem interesse em fazer ${listaProcedimentos} - vimos que o orcamento ficou em aberto.`,
  ]);
  const condicaoLinha = CONDICAO_ESPECIAL ? `\n\n${CONDICAO_ESPECIAL}` : "";
  return `${saudacao}, ${firstName}! ${corpo}${condicaoLinha}\n\n${fechamento}`;
}

// Lista orcamentos com Status "OPEN" num periodo, um item por orcamento
// (um paciente pode ter mais de um orcamento em aberto - cada um vira um
// item separado na lista, para revisao clara no painel).
export async function getOpenEstimatesList(monthsBack = 3) {
  const estimates = await clinicorp.listEstimatesInRange(monthsBack);
  const abertos = estimates.filter((e) => e.Status === "OPEN");

  return abertos.map((e) => {
    const procedimentos = consolidarProcedimentos(
      (e.ProcedureList || [])
        .map((p) => p.OperationDescription)
        .filter(Boolean)
        .map(humanizarProcedimento)
    );
    return {
      estimateId: e.id,
      patientPersonId: e.PatientId,
      name: e.PatientName,
      phone: normalizePhone(e.PatientMobilePhone),
      procedimentos,
      valor: e.Amount,
      data: e.Date ? e.Date.slice(0, 10) : null,
      professionalName: e.ProfessionalName,
      message: buildEstimateMessage(e.PatientName, procedimentos, e.Amount),
    };
  });
}
