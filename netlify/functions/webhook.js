const crypto = require("crypto");

const PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID || "1449310968276352";
const ACCESS_TOKEN = process.env.WHATSAPP_ACCESS_TOKEN;
const APP_SECRET = process.env.META_APP_SECRET;
const VERIFY_TOKEN = process.env.WHATSAPP_VERIFY_TOKEN || "turboai_verify_99";
const WORKER_URL = (process.env.WORKER_URL || "").replace(/\/+$/, "");
const ML_API_KEY = process.env.ML_API_KEY || "ml_secret_2026_xyz";

function verifySignature(rawBody, signatureHeader) {
  if (!APP_SECRET) return true;
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) return false;
  const expected = crypto
    .createHmac("sha256", APP_SECRET)
    .update(rawBody, "utf8")
    .digest("hex");
  const actual = signatureHeader.slice("sha256=".length);
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
}

async function sendText(to, body) {
  await fetch(`https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ACCESS_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "text",
      text: { body },
    }),
  });
}

async function uploadPdfMedia(base64Pdf, filename) {
  const bytes = Buffer.from(base64Pdf, "base64");
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("file", new Blob([bytes], { type: "application/pdf" }), filename);

  const res = await fetch(`https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/media`, {
    method: "POST",
    headers: { Authorization: `Bearer ${ACCESS_TOKEN}` },
    body: form,
  });
  const data = await res.json();
  return data.id;
}

async function sendDocument(to, mediaId, filename, caption) {
  await fetch(`https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ACCESS_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "document",
      document: { id: mediaId, filename, caption },
    }),
  });
}

async function downloadMediaText(mediaId) {
  const metaRes = await fetch(`https://graph.facebook.com/v21.0/${mediaId}`, {
    headers: { Authorization: `Bearer ${ACCESS_TOKEN}` },
  });
  const meta = await metaRes.json();
  if (!meta.url) return "";

  const fileRes = await fetch(meta.url, {
    headers: { Authorization: `Bearer ${ACCESS_TOKEN}` },
  });
  return (await fileRes.text()).replace(/\u0000/g, "").trim();
}

exports.handler = async (event) => {
  const params = event.queryStringParameters || {};

  if (event.httpMethod === "GET") {
    if (params["hub.mode"] === "subscribe" && params["hub.verify_token"] === VERIFY_TOKEN) {
      return { statusCode: 200, body: params["hub.challenge"] || "" };
    }
    return { statusCode: 403, body: "Forbidden" };
  }

  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method Not Allowed" };
  }

  const rawBody = event.body || "";
  const sig = event.headers["x-hub-signature-256"] || event.headers["X-Hub-Signature-256"];
  if (!verifySignature(rawBody, sig)) {
    return { statusCode: 401, body: "Invalid signature" };
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return { statusCode: 400, body: "Invalid JSON" };
  }

  const messages = payload.entry?.[0]?.changes?.[0]?.value?.messages || [];

  for (const msg of messages) {
    const from = msg.from;
    if (!from) continue;

    let text = "";
    let title = "WhatsApp Message";

    if (msg.type === "text") {
      text = msg.text?.body || "";
    } else if (msg.type === "document" && msg.document?.id) {
      title = msg.document.filename || "Document";
      text = await downloadMediaText(msg.document.id);
    }

    if (!text.trim()) {
      await sendText(from, "Send text or a .txt document (up to 10,000 words) to get a PDF AI-detection report.");
      continue;
    }

    if (!WORKER_URL) {
      await sendText(from, "Worker is not configured yet.");
      continue;
    }

    await sendText(from, "Analyzing text and generating your PDF report...");

    const workerRes = await fetch(`${WORKER_URL}/analyze`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": ML_API_KEY,
      },
      body: JSON.stringify({ text, title }),
    });

    if (!workerRes.ok) {
      await sendText(from, `Analysis failed (${workerRes.status}). Please try again.`);
      continue;
    }

    const result = await workerRes.json();
    const mediaId = await uploadPdfMedia(result.pdf_base64, "TurboAI-Report.pdf");
    const pct = ((result.avg_ai_score || 0) * 100).toFixed(1);
    await sendDocument(
      from,
      mediaId,
      "TurboAI-Report.pdf",
      `Avg AI probability: ${pct}% (${result.chunks || 0} chunks)`
    );
  }

  return { statusCode: 200, body: "EVENT_RECEIVED" };
};
