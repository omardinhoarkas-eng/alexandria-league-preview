// دوري نجوم الإسكندرية — personal assistant Edge Function.
// NVIDIA key lives in Supabase secrets (NVIDIA_API_KEY). Memory/lessons/actions
// in Postgres tables admin_memory, assistant_lessons, assistant_conversations,
// assistant_messages, assistant_actions (RLS on, service role only).
import { createClient } from "jsr:@supabase/supabase-js@2";

const MODELS = ["qwen/qwen4-35b-a3b", "z-ai/glm-5.3-flash", "moonshotai/kimi-k3.1-pro"];
const ACTIONS = new Set(["record_result","schedule_match","reschedule_match","submit_lineup","approve_lineup","reject_lineup","add_player","update_squad","publish_news","send_notification","save_memory","save_lesson","other"]);
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const clean = (v: unknown, n = 4000) => String(v ?? "").slice(0, n).trim();

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = Deno.env.get("SUPABASE_URL")!, svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const db = createClient(url, svc);
  const auth = req.headers.get("Authorization") || "";
  const { data: { user } } = await createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } }).auth.getUser();
  if (!user?.email) return json({ message: "سجّل دخولك الأول." }, 401);
  const { data: roles } = await db.from("roles").select("*").eq("email", user.email.toLowerCase());
  if (!roles?.length) return json({ message: "حسابك ملوش صلاحيات." }, 403);
  const top = roles.find((r: any) => r.role === "owner") || roles.find((r: any) => r.role === "organizer") || roles[0];
  const admin = { name: user.email.split("@")[0], team: top.team_key ? top.team_key.split("|")[1] : "",
    role: top.role === "owner" ? "super_admin" : top.role === "organizer" ? "admin" : "team_manager" };
  const key = (admin.name + "|" + admin.team).toLowerCase();
  const body = await req.json().catch(() => ({}));

  if (body.action) { // confirmed proposal only
    if (body.confirmed !== true || !ACTIONS.has(body.action.type))
      return json({ message: "الإجراء محتاج تأكيدك الصريح." }, 400);
    const { error } = await db.from("assistant_actions").insert({
      conversation_id: body.conversationId || null, admin_key: key, admin_name: admin.name,
      action_type: body.action.type, payload: body.action.payload || {},
      status: "confirmed", confirmed_at: new Date().toISOString(),
      result_note: clean(body.action.summary, 300) });
    if (error) return json({ message: error.message }, 500);
    return json({ message: "اتسجل التأكيد، والإجراء جاهز للتنفيذ من لوحة التحكم." });
  }

  const envKeys = (names: string[]) => names.flatMap((n) => (Deno.env.get(n) || "").split(",")).map((k) => k.trim()).filter(Boolean);
  const providers = [
    ...envKeys(["GROQ_API_KEYS","GROQ_API_KEY"]).map((k) => ({ name: "groq", url: "https://api.groq.com/openai/v1/chat/completions", model: "qwen/qwen3.8-27b", key: k })),
    ...envKeys(["NVIDIA_API_KEYS","NVIDIA_API_KEY","NVIDIA_API_KEY_2","NVIDIA_API_KEY_3"]).map((k) => ({ name: "nvidia", url: "https://integrate.api.nvidia.com/v1/chat/completions", model: "qwen/qwen4-35b-a3b", key: k })),
    ...envKeys(["GEMINI_API_KEYS","GEMINI_API_KEY","GOOGLE_API_KEY"]).map((k) => ({ name: "gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", model: "gemini-3.5-flash", key: k })),
    ...envKeys(["AGNES_API_KEYS","AGNES_API_KEY"]).map((k) => ({ name: "agnes", url: "https://apihub.agnes-ai.com/v1/chat/completions", model: "agnes-3.0-flash", key: k })),
  ];
  if (!providers.length) return json({ message: "المساعد لسه ما اتفعّلش: حط مفتاح واحد على الأقل في أسرار Supabase Edge Functions." }, 503);
  const msgs = (Array.isArray(body.messages) ? body.messages : []).slice(-12)
    .filter((m: any) => ["user","assistant"].includes(m?.role) && clean(m.content))
    .map((m: any) => ({ role: m.role, content: clean(m.content) }));
  if (!msgs.length || msgs[msgs.length-1].role !== "user") return json({ message: "اكتب رسالة الأول." }, 400);

  const [{ data: mem }, { data: les }] = await Promise.all([
    db.from("admin_memory").select("memory_key,memory_value").eq("admin_key", key).order("updated_at", { ascending: false }).limit(30),
    db.from("assistant_lessons").select("lesson").eq("active", true).or(`admin_key.eq.${key},admin_key.is.null`).limit(30),
  ]);
  const system = [
    "انت المساعد الشخصي لإدارة دوري نجوم الإسكندرية للهواة. رد بالعامية المصرية، قصير وواضح.",
    "البطولتين: دوري المحترفين (السن المفتوح) وAlex Pro Liga دوري النخبة الموسم التالت، بياناتهم منفصلة وما تخلطش بينهم.",
    "ساعد في القوايم والتشكيل الأساسي والبدلاء (التشكيل يقفل قبل الماتش بـ30 دقيقة، 11 أساسي) والتحديثات اللايف وكل مهام الإدارة.",
    "ممنوع تخترع نتيجة أو لاعب مش في السياق، وممنوع تطلب أو تخزن موبايل أو تاريخ ميلاد، وممنوع تنفذ كتابة من نفسك.",
    "بلوك action ممنوع تمامًا في الأسئلة والعرض والشرح (نتايج، ترتيب، قوايم، اقتراح تشكيل). البلوك بس لما الأدمن يطلب صراحة تنفيذ تغيير في البيانات، وساعتها اقترحه وحط في آخر الرد بلوك action فيه JSON {type, summary, payload}.",
    "الأنواع: " + [...ACTIONS].join(", ") + ". الأدمن بيأكد بنفسه من كارت التأكيد.",
    "لو المعلومة مش في السياق قول إنها مش عندك واسأل، ما تخمّنش.",
    "الأدمن: " + admin.name + (admin.team ? " — فريق " + admin.team : "") + " — الدور: " + admin.role,
    mem?.length ? "ذاكرة محفوظة عنه:\n" + mem.map((m: any) => "- " + m.memory_key + ": " + m.memory_value).join("\n") : "",
    les?.length ? "دروس متعلمة التزم بيها:\n" + les.map((l: any) => "- " + l.lesson).join("\n") : "",
    body.context ? "سياق الدوري الحالي:\n" + clean(body.context, 12000) : "",
  ].filter(Boolean).join("\n");

  let text = "", model = "";
  // Race all provider/key combos, fastest valid reply wins, failures skipped.
  try {
    const winner = await Promise.any(providers.slice(0, 8).map(async (pr) => {
      const r = await fetch(pr.url, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + pr.key },
        body: JSON.stringify({ model: pr.model, messages: [{ role: "system", content: system }, ...msgs], temperature: 0.4, max_tokens: 700, chat_template_kwargs: { enable_thinking: false } }),
        signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(pr.name + " HTTP " + r.status);
      const j = await r.json();
      const t = j?.choices?.[0]?.message?.content || "";
      if (!t) throw new Error(pr.name + " empty");
      return { t, m: pr.name + "/" + pr.model };
    }));
    text = winner.t; model = winner.m;
  } catch { /* all providers failed */ }
  if (!text) return json({ message: "الموديلات مش متاحة دلوقتي، جرّب تاني." }, 502);

  let reply = text.trim(), proposal = null;
  const pm = text.match(/```(?:action|json)?\s*([\s\S]*?)```/) || text.match(/(\{[\s\S]*"type"\s*:[\s\S]*\})\s*$/);
  if (pm) { reply = text.replace(pm[0], "").trim(); try { const p = JSON.parse(pm[1]);
    if (ACTIONS.has(p.type) && p.type !== "other") { reply = text.replace(pm[0], "").trim();
      proposal = { type: p.type, summary: clean(p.summary, 300), payload: p.payload || {} }; } } catch { /* ignore */ } }

  let convId = body.conversationId || null;
  try {
    if (!convId) { const { data } = await db.from("assistant_conversations")
      .insert({ admin_key: key, admin_name: admin.name, team_name: admin.team || null, role: admin.role })
      .select("id").single(); convId = data?.id; }
    if (convId) await db.from("assistant_messages").insert([
      { conversation_id: convId, sender: "admin", content: msgs[msgs.length-1].content },
      { conversation_id: convId, sender: "assistant", content: reply, model } ]);
  } catch { /* chat still works without history */ }
  return json({ reply, proposal, conversationId: convId, model });
});
