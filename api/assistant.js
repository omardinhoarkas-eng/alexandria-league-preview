// دوري نجوم الإسكندرية للهواة — AI assistant backend (Vercel serverless, Node).
// GitHub Pages cannot run this; deploy the repo on Vercel so /api/assistant works.
// Secrets come ONLY from environment variables: NVIDIA_API_KEY, DATABASE_URL.
"use strict";

const NVIDIA_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
const MODELS = ["qwen/qwen4-35b-a3b", "z-ai/glm-5.3-flash", "moonshotai/kimi-k3.1-pro"];
const ACTION_TYPES = new Set([
  "record_result", "schedule_match", "reschedule_match", "submit_lineup",
  "approve_lineup", "reject_lineup", "add_player", "update_squad",
  "publish_news", "send_notification", "save_memory", "save_lesson", "other",
]);
const ROLES = new Set(["super_admin", "admin", "team_manager", "coach", "player", "fan"]);

let pool = null;
function db() {
  if (!process.env.DATABASE_URL) return null;
  if (!pool) {
    let Pool;
    try { ({ Pool } = require("pg")); } catch { return null; } // pg not installed yet
    pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 3 });
  }
  return pool;
}

const clean = (v, max = 4000) => String(v == null ? "" : v).slice(0, max).trim();
const adminKeyOf = (a) => clean(a.name, 80).toLowerCase().replace(/\s+/g, "-") + "|" + clean(a.team, 80).toLowerCase().replace(/\s+/g, "-");

function systemPrompt(admin, context, memory, lessons) {
  return [
    "انت مساعد ذكاء اصطناعي لإدارة دوري نجوم الإسكندرية للهواة (الكورة للجميع)، دوري كورة هواة في إسكندرية، مصر. رد بالعامية المصرية، قصير وواضح ومباشر.",
    "البطولتين: دوري المحترفين (السن المفتوح) و Alex Pro Liga — دوري النخبة (الموسم التالت). النتايج والترتيب والإحصائيات منفصلة لكل بطولة، ما تخلطش بينهم أبدًا.",
    "الأدوار: سوبر أدمن (كل حاجة: أدوار، قواعد، بطولات، إشعارات يدوية، حذف/تصحيح)، أدمن (ماتشات ونتايج وأحداث وروابط بث/هايلايتس/فيسبوك، أخبار، اعتماد تشكيلات وطلبات تسجيل)، إداري فريق وكوتش (فريقهم بس: قائمة، لعيبة، تشكيل أساسي وبدلاء يقفل قبل الماتش بـ30 دقيقة)، لاعب وجمهور (عرض بس). محدش يعتمد طلب فريقه بنفسه، ومحدش يدي نفسه أدمن.",
    "قواعد المحترفين: سن مفتوح، قائمة 7-25، تسجيل مفتوح، فوز 3 وتعادل 1، كسر تعادل فارق أهداف ثم أهداف ثم مواجهات مباشرة ثم لعب نظيف، 3 إنذارات = إيقاف ماتش، طرد = ماتش، بدلاء لحد 7، 11 لاعب أساسي.",
    "قواعد Alex Pro Liga: حد أدنى 18 سنة، تحت 21 بحد أقصى 8 في القائمة و3 في الأساسي، قائمة 10-30، تسجيل مقفول حاليًا، كسر تعادل مواجهات مباشرة أولًا، 3 إنذارات = إيقاف ماتش، طرد = ماتشين، بدلاء لحد 9، 11 لاعب أساسي.",
    "ممنوع تمامًا: تخترع نتيجة أو ترتيب أو لاعب مش في السياق، تطلب أو تخزن رقم موبايل أو تاريخ ميلاد، تنفذ أي كتابة من نفسك.",
    "أي إجراء بيغيّر بيانات (نتيجة، جدول، تشكيل، لاعب، خبر، إشعار، حفظ ذاكرة/درس) لازم يبقى اقتراح بس: اشرحه بكلام بسيط وبعدين حط بلوك واحد بالشكل ده في آخر الرد:",
    "```action\n{\"type\":\"record_result\",\"summary\":\"وصف قصير بالعربي\",\"payload\":{}}\n```",
    "الأنواع المسموحة: " + [...ACTION_TYPES].join(", ") + ". الأدمن هيشوف كارت تأكيد ويدوس بنفسه؛ من غير دوسه مفيش حاجة بتتنفذ. الأسئلة العادية رد عليها من غير بلوك.",
    "لو المعلومة مش في السياق قول صراحة إنها مش عندك واسأل الأدمن، ما تخمّنش.",
    "",
    "الأدمن الحالي: " + clean(admin.name, 80) + (admin.team ? " — فريق " + clean(admin.team, 80) : "") + " — الدور: " + admin.role,
    memory.length ? "\nذاكرة محفوظة عن الأدمن ده:\n" + memory.map((m) => "- " + m.memory_key + ": " + m.memory_value).join("\n") : "",
    lessons.length ? "\nدروس متعلمة (التزم بيها):\n" + lessons.map((l) => "- " + l.lesson).join("\n") : "",
    context ? "\nسياق الدوري الحالي (من واجهة التطبيق):\n" + clean(context, 12000) : "",
  ].join("\n");
}

async function loadMemory(adminKey) {
  const p = db(); if (!p) return { memory: [], lessons: [] };
  try {
    const [m, l] = await Promise.all([
      p.query("SELECT memory_key, memory_value FROM admin_memory WHERE admin_key=$1 ORDER BY updated_at DESC LIMIT 30", [adminKey]),
      p.query("SELECT lesson FROM assistant_lessons WHERE active AND (admin_key=$1 OR admin_key IS NULL) ORDER BY created_at DESC LIMIT 30", [adminKey]),
    ]);
    return { memory: m.rows, lessons: l.rows };
  } catch { return { memory: [], lessons: [] }; }
}

async function callModel(messages) {
  let lastErr = null;
  for (const model of MODELS) {
    try {
      const r = await fetch(NVIDIA_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + process.env.NVIDIA_API_KEY },
        body: JSON.stringify({ model, messages, temperature: 0.4, max_tokens: 1200 }),
      });
      if (!r.ok) { lastErr = new Error(model + " HTTP " + r.status); continue; }
      const j = await r.json();
      const text = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
      if (text) return { text: String(text), model };
      lastErr = new Error(model + " empty reply");
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("all models failed");
}

function extractProposal(text) {
  const m = text.match(/```action\s*([\s\S]*?)```/);
  if (!m) return { reply: text.trim(), proposal: null };
  try {
    const p = JSON.parse(m[1]);
    if (!ACTION_TYPES.has(p.type)) return { reply: text.replace(m[0], "").trim(), proposal: null };
    return {
      reply: text.replace(m[0], "").trim(),
      proposal: { type: p.type, summary: clean(p.summary, 300), payload: (p.payload && typeof p.payload === "object") ? p.payload : {} },
    };
  } catch { return { reply: text.replace(m[0], "").trim(), proposal: null }; }
}

async function handleChat(body, res) {
  if (!process.env.NVIDIA_API_KEY) return res.status(503).json({ error: "setup_pending", message: "المساعد لسه ما اتفعّلش: NVIDIA_API_KEY مش مضبوط في بيئة النشر." });
  const admin = body.admin || {};
  admin.name = clean(admin.name, 80); admin.team = clean(admin.team, 80);
  admin.role = ROLES.has(admin.role) ? admin.role : "admin";
  if (!admin.name) return res.status(400).json({ error: "admin_name_required" });
  const history = Array.isArray(body.messages) ? body.messages.slice(-12) : [];
  const msgs = history.filter((m) => m && (m.role === "user" || m.role === "assistant") && clean(m.content))
    .map((m) => ({ role: m.role, content: clean(m.content, 4000) }));
  if (!msgs.length || msgs[msgs.length - 1].role !== "user") return res.status(400).json({ error: "message_required" });

  const key = adminKeyOf(admin);
  const { memory, lessons } = await loadMemory(key);
  const messages = [{ role: "system", content: systemPrompt(admin, body.context, memory, lessons) }, ...msgs];
  const { text, model } = await callModel(messages);
  const { reply, proposal } = extractProposal(text);

  let conversationId = clean(body.conversationId, 64) || null;
  const p = db();
  if (p) {
    try {
      if (!conversationId) {
        const c = await p.query(
          "INSERT INTO assistant_conversations (admin_key, admin_name, team_name, role) VALUES ($1,$2,$3,$4) RETURNING id",
          [key, admin.name, admin.team || null, admin.role]);
        conversationId = c.rows[0].id;
      }
      await p.query("INSERT INTO assistant_messages (conversation_id, sender, content) VALUES ($1,'admin',$2)",
        [conversationId, msgs[msgs.length - 1].content]);
      await p.query("INSERT INTO assistant_messages (conversation_id, sender, content, model) VALUES ($1,'assistant',$2,$3)",
        [conversationId, reply, model]);
      await p.query("UPDATE assistant_conversations SET updated_at=now() WHERE id=$1", [conversationId]);
    } catch { /* chat still answers if logging fails */ }
  }
  return res.status(200).json({ reply, proposal, model, conversationId, dbConfigured: !!p });
}

async function handleAction(body, res) {
  // Reached ONLY after the admin taps confirm on the proposal card in the UI.
  if (body.confirmed !== true) return res.status(400).json({ error: "confirmation_required", message: "لازم الأدمن يدوس تأكيد الأول." });
  const admin = body.admin || {};
  admin.name = clean(admin.name, 80); admin.team = clean(admin.team, 80);
  admin.role = ROLES.has(admin.role) ? admin.role : "admin";
  const action = body.action || {};
  if (!admin.name || !ACTION_TYPES.has(action.type)) return res.status(400).json({ error: "invalid_action" });
  const payload = (action.payload && typeof action.payload === "object") ? action.payload : {};
  const p = db();
  if (!p) return res.status(503).json({ error: "setup_pending", message: "قاعدة البيانات مش مربوطة (DATABASE_URL)، فالإجراء ما اتسجلش." });
  const key = adminKeyOf(admin);
  const ins = await p.query(
    `INSERT INTO assistant_actions (conversation_id, admin_key, admin_name, action_type, payload, status, confirmed_at)
     VALUES ($1,$2,$3,$4,$5,'confirmed',now()) RETURNING id, created_at`,
    [clean(body.conversationId, 64) || null, key, admin.name, action.type, JSON.stringify({ summary: clean(action.summary, 300), ...payload })]);
  // Memory/lesson actions apply immediately (they only touch assistant tables).
  if (action.type === "save_memory" && payload.key && payload.value) {
    await p.query(
      `INSERT INTO admin_memory (admin_key, admin_name, team_name, role, memory_key, memory_value)
       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (admin_key, memory_key)
       DO UPDATE SET memory_value=EXCLUDED.memory_value, updated_at=now()`,
      [key, admin.name, admin.team || null, admin.role, clean(payload.key, 120), clean(payload.value, 2000)]);
  }
  if (action.type === "save_lesson" && payload.lesson) {
    await p.query("INSERT INTO assistant_lessons (admin_key, lesson) VALUES ($1,$2)", [key, clean(payload.lesson, 2000)]);
  }
  return res.status(200).json({
    ok: true, actionId: ins.rows[0].id, status: "confirmed",
    message: "اتسجل الإجراء بعد تأكيدك. تطبيقه على بيانات الدوري بيتم من إدارة التطبيق، مش تلقائيًا من هنا.",
  });
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", process.env.ASSISTANT_ALLOWED_ORIGIN || "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};
  try {
    if (body.type === "action") return await handleAction(body, res);
    return await handleChat(body, res);
  } catch (e) {
    return res.status(502).json({ error: "assistant_unavailable", message: "المساعد مش متاح دلوقتي، جرّب تاني كمان شوية." });
  }
};
