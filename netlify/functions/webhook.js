const TELEGRAM_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const ML_API_KEY = process.env.ML_API_KEY;
const WORKER_URL = "https://turboai-worker.onrender.com/analyze";

async function sendMessage(chatId, text) {
  await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: String(text).slice(0, 4000)
    })
  });
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return { statusCode: 200, body: "TurboAI Telegram webhook is live." };
  }

  let chatId = null;

  try {
    const update = JSON.parse(event.body || "{}");
    const message = update.message;

    if (!message || !message.chat || !message.text) {
      return { statusCode: 200, body: "OK" };
    }

    chatId = message.chat.id;
    const text = message.text.trim();

    if (text === "/start") {
      await sendMessage(
        chatId,
        "Welcome to TurboAI!\n\nPaste any text here and I'll check it for AI-generated content."
      );
      return { statusCode: 200, body: "OK" };
    }

    const res = await fetch(WORKER_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": ML_API_KEY,
        "Authorization": `Bearer ${ML_API_KEY}`
      },
      body: JSON.stringify({ text })
    });

    const raw = await res.text();
    let reply;

    try {
      const data = JSON.parse(raw);
      reply =
        typeof data === "string"
          ? data
          : data.result || data.message || JSON.stringify(data, null, 2);
    } catch {
      reply = `Worker status ${res.status}:\n${raw || "(empty response)"}`;
    }

    await sendMessage(chatId, reply);
  } catch (err) {
    console.error("Webhook error:", err);
    if (chatId) {
      await sendMessage(chatId, `Error: ${err.message}`);
    }
  }

  return { statusCode: 200, body: "OK" };
};
