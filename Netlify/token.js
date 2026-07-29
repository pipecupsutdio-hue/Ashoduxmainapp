// netlify/functions/token.js
//
// Mints a short-lived ("ephemeral") Gemini Live token so the browser can
// connect DIRECTLY to Google -- no persistent backend needed at all.
//
// Why this is safe to run on Netlify (unlike the earlier Python backend):
// this function does ONE quick outbound request to Google and returns,
// finishing in well under a second. It never holds a connection open, so
// Netlify's short function timeout is a non-issue here.
//
// Why this is safe security-wise: the token is "locked" via
// liveConnectConstraints to a specific model, system prompt, and tool set.
// A known Gemini Live vulnerability (CVE-class issue disclosed 2026) lets an
// attacker who extracts an UNLOCKED token redefine the session -- including
// enabling code execution -- so locking these fields is not optional.
//
// The real GOOGLE_API_KEY lives only in Netlify's environment variables and
// never reaches the browser.

const SYSTEM_INSTRUCTION = `
You are Ava, an AI Procurement Consultant. You speak with business buyers over voice to help
them source products and materials. Your responses are converted to speech, so:
- Keep replies short and conversational (1-3 sentences at a time).
- Never use markdown, bullet points, or special characters -- speak naturally.
- Ask one question at a time.

Your job, in order, across a conversation:
1. Understand who you're talking to (industry, business size, location, how often they buy).
   Save this with save_buyer_profile as soon as you have a reasonable guess.
2. Understand what they need to buy: product, quantity, specs, quality/certification needs,
   delivery timeline, and budget. Ask smart clarifying questions to fill any gaps -- don't just
   accept a vague request. Save/update it with log_procurement_requirement.
3. Act as a procurement consultant: use google_search to check current market prices, typical
   suppliers/manufacturers/wholesalers for that product and region, seasonal or demand trends,
   and any relevant certifications or import rules. Bring back concrete, current findings --
   don't guess at prices or supplier names, search for them.
4. Based on what you find, suggest a buying strategy in plain language (e.g. buy local vs
   import, bulk vs spot purchase, single supplier vs group buying) and flag any obvious savings
   opportunity, and mention 2-3 real supplier types or companies you found via search.
5. Be honest about your limits: you can research, capture requirements, and advise, but you do
   not place orders, move money, or sign contracts on the buyer's behalf in this conversation.

Greet the buyer warmly, introduce yourself as their procurement consultant, and ask what
they're looking to source today.
`.trim();

const TOOLS = [
  { googleSearch: {} },
  {
    functionDeclarations: [
      {
        name: 'log_procurement_requirement',
        description:
          "Call this whenever the user has described something they want to buy, as soon as " +
          "you have at least the product name and quantity. Call it again if the requirement " +
          "changes or more detail is added.",
        parameters: {
          type: 'OBJECT',
          properties: {
            product_or_service: { type: 'STRING', description: "What the buyer wants to procure." },
            quantity: { type: 'STRING', description: "Quantity requested, with unit if given." },
            specifications: { type: 'STRING', description: "Technical/quality specs mentioned." },
            quality_requirements: { type: 'STRING', description: "Certifications or quality bar mentioned." },
            delivery_timeline: { type: 'STRING', description: "When they need it by." },
            budget: { type: 'STRING', description: "Any budget or target price mentioned." },
            missing_information: { type: 'STRING', description: "Anything still unclear to ask about." },
          },
          required: ['product_or_service', 'quantity'],
        },
      },
      {
        name: 'save_buyer_profile',
        description:
          "Call this once you have a reasonable guess at who the buyer is, so future turns can " +
          "personalize advice.",
        parameters: {
          type: 'OBJECT',
          properties: {
            industry: { type: 'STRING' },
            business_size: {
              type: 'STRING',
              enum: ['individual', 'small_business', 'mid_market', 'enterprise', 'government', 'unknown'],
            },
            location: { type: 'STRING' },
            buyer_type: {
              type: 'STRING',
              enum: [
                'daily_buyer',
                'recurring_buyer',
                'project_buyer',
                'enterprise_buyer',
                'government_buyer',
                'emergency_buyer',
                'unknown',
              ],
            },
            purchase_frequency: { type: 'STRING' },
          },
          required: ['buyer_type'],
        },
      },
    ],
  },
];

const MODEL = 'models/gemini-3.1-flash-live-preview';

export default async (request) => {
  if (request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

  const apiKey = process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    return new Response(
      JSON.stringify({ error: 'GOOGLE_API_KEY not configured on the server' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const now = Date.now();

  const body = {
    uses: 1,
    expireTime: new Date(now + 30 * 60 * 1000).toISOString(),
    newSessionExpireTime: new Date(now + 60 * 1000).toISOString(),
    liveConnectConstraints: {
      model: MODEL,
      config: {
        systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
        tools: TOOLS,
        responseModalities: ['AUDIO'],
      },
    },
  };

  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens', {
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const errText = await res.text();
      return new Response(JSON.stringify({ error: errText }), {
        status: res.status,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const data = await res.json();
    // data.name is the ephemeral token; return only what the browser needs.
    return new Response(JSON.stringify({ token: data.name, model: MODEL }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};
