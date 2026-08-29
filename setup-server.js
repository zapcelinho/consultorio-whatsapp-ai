// Servidor do ASSISTENTE DE CONFIGURACAO - roda uma vez so, na primeira
// instalacao (ou ao reinstalar em outro computador / trocar de clinica).
// Nao precisa de .env preenchido para rodar - e o proprio jeito de criar
// esse .env.
//
// Como usar:
//   npm run setup
// Depois abra http://localhost:4002 no navegador e siga os passos.

import express from "express";
import axios from "axios";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import crypto from "crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENV_PATH = path.join(__dirname, ".env");
const CLINIC_CONFIG_PATH = path.join(__dirname, "config", "clinic.json");

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public-setup")));

// ---------- Testes de conexao, um por servico ----------

app.post("/api/testar/anthropic", async (req, res) => {
  const { apiKey } = req.body;
  try {
    await axios.post(
      "https://api.anthropic.com/v1/messages",
      { model: "claude-sonnet-4-6", max_tokens: 10, messages: [{ role: "user", content: "oi" }] },
      { headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" } }
    );
    res.json({ ok: true });
  } catch (err) {
    res.json({ ok: false, erro: err.response?.data?.error?.message || err.message });
  }
});

app.post("/api/testar/zapi", async (req, res) => {
  const { instanceId, token, clientToken } = req.body;
  try {
    const response = await axios.get(
      `https://api.z-api.io/instances/${instanceId}/token/${token}/status`,
      { headers: { "Client-Token": clientToken } }
    );
    res.json({ ok: true, detalhes: response.data });
  } catch (err) {
    res.json({ ok: false, erro: err.response?.data?.message || err.response?.data?.error || err.message });
  }
});

app.post("/api/testar/clinicorp", async (req, res) => {
  const { apiUser, apiToken } = req.body;
  try {
    const credentials = Buffer.from(`${apiUser}:${apiToken}`).toString("base64");
    const response = await axios.get("https://api.clinicorp.com/rest/v1/business/list", {
      headers: { Authorization: `Basic ${credentials}` },
    });
    res.json({ ok: true, clinicas: response.data });
  } catch (err) {
    res.json({ ok: false, erro: err.response?.data?.Message || err.message });
  }
});

// Depois de confirmado o acesso a Clinicorp, busca o code_link nao e
// automatico (vem da URL do link de Agendamento Online, que o usuario
// precisa colar manualmente - nao ha endpoint de API para isso).

// ---------- Finalizacao: grava .env e config/clinic.json ----------

app.post("/api/finalizar", (req, res) => {
  try {
    const {
      anthropicApiKey,
      zapiInstanceId,
      zapiToken,
      zapiClientToken,
      clinicorpApiUser,
      clinicorpApiToken,
      clinicorpSubscriberId,
      clinicorpBusinessId,
      clinicorpCodeLink,
      allowedTestPhones,
      port,
      clinicName,
      address,
      hours,
      paymentMethods,
      defaultProfessionalName,
      specialistRules,
    } = req.body;

    const webhookSecret = crypto.randomBytes(16).toString("hex");

    const envContent = `# Gerado automaticamente pelo assistente de configuracao (npm run setup)
# em ${new Date().toISOString()}

# Anthropic (Claude)
ANTHROPIC_API_KEY=${anthropicApiKey || ""}

# Z-API (https://www.z-api.io)
ZAPI_INSTANCE_ID=${zapiInstanceId || ""}
ZAPI_TOKEN=${zapiToken || ""}
ZAPI_CLIENT_TOKEN=${zapiClientToken || ""}
ZAPI_WEBHOOK_SECRET=${webhookSecret}

# Clinicorp
CLINICORP_BASE_URL=https://api.clinicorp.com
CLINICORP_API_USER=${clinicorpApiUser || ""}
CLINICORP_API_TOKEN=${clinicorpApiToken || ""}
CLINICORP_SUBSCRIBER_ID=${clinicorpSubscriberId || "xxxxxxxx"}
CLINICORP_DEFAULT_BUSINESS_ID=${clinicorpBusinessId || ""}
CLINICORP_CODE_LINK=${clinicorpCodeLink || ""}

# Filtro de seguranca para testes (deixe vazio para desativar)
ALLOWED_TEST_PHONES=${allowedTestPhones || ""}

PORT=${port || 3000}
`;

    fs.writeFileSync(ENV_PATH, envContent, "utf-8");

    const clinicConfig = {
      clinicName,
      address,
      hours,
      paymentMethods,
      defaultProfessionalName,
      specialistRules: specialistRules || [],
    };
    fs.mkdirSync(path.dirname(CLINIC_CONFIG_PATH), { recursive: true });
    fs.writeFileSync(CLINIC_CONFIG_PATH, JSON.stringify(clinicConfig, null, 2), "utf-8");

    res.json({ ok: true, webhookSecret });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

const port = 4002;
app.listen(port, () => {
  console.log(`Assistente de configuracao rodando em http://localhost:${port}`);
});
