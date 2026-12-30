const crypto = require("crypto");

function cleanUrl(url) {
  return (url || "").replace(/\/+$/, "");
}

function verifySignature(rawBody, signatureHeader, appSecret) {
  if (!appSecret) return true;
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) return false;

  const expected = crypto
    .createHmac("sha256", appSecret)
    .update(rawBody, "utf8")
    .digest("hex");
  const actual = signatureHeader.slice("sha256=".length);

  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
}

async function graphRequest(path, accessToken, options = {}) {
  const res = await fetch(`https://graph.facebook.com/v21.0/${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(options.headers || {}),
    },
  });
  const data = await res.json();
  if (!res.ok) {
    console.log("Graph error:", res.status, JSON.stringify(data));
  }
  return data;
}

async function sendText(to, body, cfg) {
  await graphRequest(`${cfg.phoneNumberId}/messages`, cfg.accessToken, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "text",
      text: { body },
    }),
  });
}

async function uploadPdf(base64Pdf, filename, cfg) {
  const bytes = Buffer.from(base64Pdf, "base64");
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("file", new Blob([bytes], { type: "application/pdf" }), filename);

  const data = await graphRequest(`${cfg.phoneNumberId}/media`, cfg.accessToken, {
    method: "POST",
    body: form,
  });
  return data.id;
}

async function sendPdf(to, mediaId, filename, caption, cfg) {
  await graphRequest(`${cfg.phoneNumberId}/messages`, cfg.accessToken, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "document",
      document: { id: mediaId, filename, caption },
    }),
  });
}

async function readDocumentText(mediaId, accessToken) {
  const meta = await graphRequest(mediaId, accessToken);
  if (!meta.url) return "";

  const res = await fetch(meta.url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return (await res.text()).replace(/\u0000/g, "").trim();
}

async function handleMessage(msg, cfg) {
  const from = msg.from;
  if (!from) return;

  console.log("Incoming msg type:", msg.type, "from:", from);

  let text = "";
  let title = "WhatsApp Message";

  if (msg.type === "text") {
    text = msg.text?.body || "";
  } else if (msg.type === "document" && msg.document?.id) {
    title = msg.document.filename || "Document";
    text = await readDocumentText(msg.document.id, cfg.accessToken);
  }

  if (!text.trim()) {
    await sendText(
      from,
      "Send text or a .txt document (up to 10,000 words) to get a PDF AI-detection report.",
      cfg
    );
    return;
  }

  if (!cfg.workerUrl) {
    await sendText(from, "Worker is not configured yet.", cfg);
    return;
  }

  await sendText(from, "Analyzing text and generating your PDF report...", cfg);

  const workerRes = await fetch(`${cfg.workerUrl}/analyze`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": cfg.mlApiKey || "",
    },
    body: JSON.stringify({ text, title }),
  });

  console.log("Worker status:", workerRes.status);

  if (!workerRes.ok) {
    await sendText(from, `Analysis failed (${workerRes.status}). Please try again.`, cfg);
    return;
  }

  const result = await workerRes.json();
  const mediaId = await uploadPdf(result.pdf_base64, "TurboAI-Report.pdf", cfg);
  const pct = ((result.avg_ai_score || 0) * 100).toFixed(1);

  await sendPdf(
    from,
    mediaId,
    "TurboAI-Report.pdf",
    `Avg AI probability: ${pct}% (${result.chunks || 0} chunks)`,
    cfg
  );
}

exports.handler = async (event) => {
  const cfg = {
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID,
    accessToken: process.env.WHATSAPP_ACCESS_TOKEN,
    appSecret: process.env.META_APP_SECRET,
    verifyToken: process.env.WHATSAPP_VERIFY_TOKEN,
    workerUrl: cleanUrl(process.env.WORKER_URL),
    mlApiKey: process.env.ML_API_KEY,
  };

  const params = event.queryStringParameters || {};

  if (event.httpMethod === "GET") {
    const valid =
      params["hub.mode"] === "subscribe" && params["hub.verify_token"] === cfg.verifyToken;
    return valid
      ? { statusCode: 200, body: params["hub.challenge"] || "" }
      : { statusCode: 403, body: "Forbidden" };
  }

  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method Not Allowed" };
  }

  const rawBody = event.body || "";
  const sig = event.headers["x-hub-signature-256"] || event.headers["X-Hub-Signature-256"];
  if (!verifySignature(rawBody, sig, cfg.appSecret)) {
    console.log("Signature check failed");
    return { statusCode: 401, body: "Invalid signature" };
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return { statusCode: 400, body: "Invalid JSON" };
  }

  const messages = payload.entry?.[0]?.changes?.[0]?.value?.messages || [];
  console.log("Messages count:", messages.length);

  for (const msg of messages) {
    await handleMessage(msg, cfg);
  }

  return { statusCode: 200, body: "EVENT_RECEIVED" };
};
