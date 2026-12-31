export async function handler(event) {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: JSON.stringify({ error: "Method not allowed" }) };
  }

  try {
    const workerUrl = (process.env.WORKER_URL || "https://turboai-worker.onrender.com").replace(/\/$/, "");
    const apiKey = process.env.ML_API_KEY;

    const response = await fetch(`${workerUrl}/analyze`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { "x-api-key": apiKey } : {})
      },
      body: event.body
    });

    const data = await response.text();
    return {
      statusCode: response.status,
      headers: { "Content-Type": "application/json" },
      body: data
    };
  } catch (err) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: err.message || "Proxy request failed" })
    };
  }
}
