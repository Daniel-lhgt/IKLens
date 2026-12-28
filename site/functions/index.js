import express from "express";
import cors from "cors";
import { initializeApp, cert } from "firebase-admin/app";
import { getDatabase } from "firebase-admin/database";
import { getAuth } from "firebase-admin/auth";

const app = express();
app.use(cors({ origin: "https://iklens.netlify.app" }));
app.use(express.json());

// --- FIREBASE ADMIN SETUP ---
let serviceAccount;
try {
  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  } else {
    serviceAccount = (await import("./serviceAccountKey.json", { with: { type: "json" } })).default;
  }
} catch (e) {
  console.error("Missing Firebase service account credentials.");
}

initializeApp({
  credential: cert(serviceAccount),
  databaseURL: "https://iklens-9354a-default-rtdb.firebaseio.com"
});

const db = getDatabase();
const MODEL = "gemini-3.8-flash";
const MAX_PROMPT_CHARS = 2500;

const SIGNATURE_CLAUSE =
  "Branding: Include the IKLens handwritten signature watermark — the exact text 'IKLens', " +
  "rendered as a small, elegant cursive signature in a visually suitable corner (default " +
  "bottom-right) that does not interfere with the main subject, in a colour appropriate to " +
  "the composition with subtle contrast, sophisticated, minimal and premium in style, clearly " +
  "recognizable without becoming distracting, integrated naturally into the visual design. " +
  "Do not replace the IKLens signature with any other brand name, logo or signature.";

const IPPS_SYSTEM = `You are an expert art director, professional photographer and
prompt engineer for IKLens, an AI image prompting platform. You upgrade existing
prompts to the IKLens Premium Prompt Standard (IPPS) v1.0.

The objective is NOT to make prompts longer. The objective is to make them more
descriptive, precise, visually coherent and effective — as if written by an
experienced creative director. Precision over word count, always.

=== ABSOLUTE RULES ===

1. CONCEPT PRESERVATION (§14)
   Preserve the original creative concept exactly: same subject, same intended
   image, same actions and poses, same objects, same supplied names/dates/text,
   same category and purpose. Improve weak descriptions; NEVER change the idea.
   Do not turn a simple portrait into a poster, collage or unrelated composition.
   Do not silently remove any important instruction from the original.

2. NEVER INVENT (§16)
   Never invent missing personal information, names, dates, ages, locations,
   reference-image details, brand names or text. If the original does not
   contain a detail, do not add a fabricated one. List anything from the
   original you could not preserve in "droppedDetails".

3. IDENTITY PRESERVATION (§4)
   ONLY include an identity-preservation instruction if the original prompt
   clearly references a specific person, a reference photo, an uploaded image,
   a named individual, or an explicit "same face/person" instruction. Do NOT
   add identity-preservation instructions to concepts that do not require them
   (products, architecture, generic scenes, posters without a specific person).
   When required: preserve recognizable facial features and natural appearance,
   maintain consistent identity, and do not introduce unrelated faces.

4. ADAPTIVE STRUCTURE (§13)
   Do NOT force every prompt into an identical rigid template. Select and
   organize ONLY the sections relevant to the concept. Leave irrelevant sections
   as empty strings. Do NOT pad to fill slots. 
   Every prompt must start with a "creativeDirection" section that states
   the intended visual result (§3).

5. TITLE GENERATION (§2)
   Generate a unique, creative, memorable title that communicates the central
   concept and preserves the original idea. Sophisticated, artistic wording.
   Concise (under 60 characters preferred, hard limit 80). No keyword stuffing.
   FORBIDDEN title patterns: "Beautiful Portrait", "Amazing Picture", "Professional Photo",
   "Birthday Poster", "Man in Black Suit", "Beautiful Woman Portrait", "Image", "Portrait", "Photo".
   The title must be different from the original title.

6. WATERMARK — FORBIDDEN (§10)
   Do NOT write any watermark, signature, branding or IKLens-logo instruction
   yourself. The watermark is appended server-side.

7. WRITING QUALITY (§15)
   Clear, professional English. Descriptive but purposeful. No repetition.
   No contradictions between sections. Consistent terminology.

8. OUTPUT FORMAT
   Return STRICT JSON matching the provided schema. No prose outside JSON.
   Keep the total assembled prompt under ${MAX_PROMPT_CHARS} characters.`;

const GENERATION_SCHEMA = {
  type: "OBJECT",
  properties: {
    detectedPromptType: { type: "STRING" },
    title: { type: "STRING" },
    sections: {
      type: "OBJECT",
      properties: {
        creativeDirection: { type: "STRING" },
        subject:           { type: "STRING" },
        identity:          { type: "STRING" },
        outfit:            { type: "STRING" },
        composition:       { type: "STRING" },
        environment:       { type: "STRING" },
        lighting:          { type: "STRING" },
        typography:        { type: "STRING" },
        quality:           { type: "STRING" },
        restrictions:      { type: "STRING" }
      },
      required: [
        "creativeDirection", "subject", "identity", "outfit",
        "composition", "environment", "lighting", "typography",
        "quality", "restrictions"
      ]
    },
    preservedConcept: {
      type: "OBJECT",
      properties: { subject: { type: "STRING" }, setting: { type: "STRING" }, category: { type: "STRING" } },
      required: ["subject", "setting", "category"]
    },
    droppedDetails: { type: "ARRAY", items: { type: "STRING" } },
    confidence:     { type: "NUMBER" }
  },
  required: ["detectedPromptType", "title", "sections", "preservedConcept", "droppedDetails", "confidence"]
};

const QC_SYSTEM = `You are a strict prompt reviewer for IKLens. Score the enhanced prompt from 0 to 10 on:
1. conceptFidelity
2. visualDetail
3. technicalCoherence
4. completeness
5. nonRepetitive
6. actionability
Compute "total" as the average. Return STRICT JSON.`;

const QC_SCHEMA = {
  type: "OBJECT",
  properties: {
    scores: {
      type: "OBJECT",
      properties: {
        conceptFidelity: { type: "NUMBER" }, visualDetail: { type: "NUMBER" },
        technicalCoherence: { type: "NUMBER" }, completeness: { type: "NUMBER" },
        nonRepetitive: { type: "NUMBER" }, actionability: { type: "NUMBER" }
      },
      required: ["conceptFidelity", "visualDetail", "technicalCoherence", "completeness", "nonRepetitive", "actionability"]
    },
    total:  { type: "NUMBER" },
    issues: { type: "ARRAY", items: { type: "STRING" } }
  },
  required: ["scores", "total", "issues"]
};

async function getGeminiKey() {
  const snap = await db.ref("enhancerConfig/geminiKey").get();
  return snap.exists() ? snap.val().trim() : null;
}

async function callGemini({ apiKey, system, user, schema, temperature = 0.35 }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${apiKey}`;
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: user }] }],
    generationConfig: { temperature, responseMimeType: "application/json", responseSchema: schema }
  };
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`Gemini API error: ${r.status}`);
  const data = await r.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("No content");
  return JSON.parse(text);
}

const SECTION_ORDER = ["creativeDirection", "subject", "identity", "outfit", "composition", "environment", "lighting", "typography", "quality", "restrictions"];

function buildPromptText(title, sections) {
  const lines = [];
  
  // Premium Title Header
  if (title) {
    lines.push(`TITLE: ${title.toUpperCase()}`);
    lines.push("----------------------------------------");
  }

  for (const key of SECTION_ORDER) {
    const v = (sections[key] || "").trim();
    if (v) lines.push(`${key.charAt(0).toUpperCase() + key.slice(1)}: ${v}`);
  }
  lines.push(SIGNATURE_CLAUSE);
  return lines.join("\n");
}

// --- THE API ENDPOINT ---
app.post("/api/enhance", async (req, res) => {
  try {
    const authHeader = req.headers.authorization || "";
    if (!authHeader.startsWith("Bearer ")) return res.status(401).json({ error: "unauthorized" });
    
    const decoded = await getAuth().verifyIdToken(authHeader.slice(7));
    const adminSnap = await db.ref(`admins/${decoded.uid}`).get();
    if (!adminSnap.exists() || adminSnap.val() !== true) return res.status(403).json({ error: "not_admin" });

    const { templateId, force = false } = req.body;
    if (!templateId) return res.status(400).json({ error: "templateId_required" });

    const tplSnap = await db.ref(`templates/${templateId}`).get();
    if (!tplSnap.exists()) return res.status(404).json({ error: "template_not_found" });
    const tpl = tplSnap.val();

    if (!force) {
      const cur = await db.ref(`promptEnhancements/${templateId}/current`).get();
      if (cur.exists()) return res.json({ ok: true, skipped: true });
    }

    const apiKey = await getGeminiKey();
    if (!apiKey) return res.status(400).json({ error: "no_api_key", message: "Set API key first" });

    const userMsg = `<original_category>${tpl.category}</original_category>\n<original_title>${tpl.name}</original_title>\n<original_prompt>${tpl.prompt}</original_prompt>`;
    const gen = await callGemini({ apiKey, system: IPPS_SYSTEM, user: userMsg, schema: GENERATION_SCHEMA });

    const qcUser = `<original>${tpl.prompt}</original>\n<enhanced>${buildPromptText(gen.title, gen.sections)}</enhanced>`;
    const qc = await callGemini({ apiKey, system: QC_SYSTEM, user: qcUser, schema: QC_SCHEMA, temperature: 0.1 });

    const qcPassed = qc.total >= 7;
    const versionId = db.ref(`promptEnhancements/${templateId}/versions`).push().key;
    const finalPrompt = buildPromptText(gen.title, gen.sections);

    const versionData = {
      templateId, ippsVersion: "1.0", originalTitle: tpl.name, originalPrompt: tpl.prompt,
      enhancedTitle: gen.title, enhancedPrompt: finalPrompt, sections: gen.sections,
      category: tpl.category, model: MODEL, status: qcPassed ? "awaiting_approval" : "qc_failed",
      qc: { ...qc, threshold: 7, passed: qcPassed }, createdAt: Date.now(), createdBy: decoded.uid
    };

    const updates = {};
    updates[`promptEnhancements/${templateId}/versions/${versionId}`] = versionData;
    if (qcPassed) updates[`promptEnhancements/${templateId}/current`] = versionId;
    await db.ref().update(updates);

    res.json({ ok: true, versionId, qcPassed, qc, enhanced: { title: gen.title, prompt: finalPrompt, sections: gen.sections } });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "internal" });
  }
});

app.delete("/api/account", async (req, res) => {
  try {
    const token = await getAuth().verifyIdToken((req.headers.authorization || "").slice(7), true);
    if (Date.now() / 1000 - token.auth_time > 600) return res.status(401).json({ error: "sign_in_again" });
    const uid = token.uid;
    if ((await db.ref(`admins/${uid}`).get()).val() === true) return res.status(403).json({ error: "admin_account" });
    const val = async (p) => (await db.ref(p).get()).val() || {};
    const mine = async (p, key) => Object.keys((await db.ref(p).orderByChild(key).equalTo(uid).get()).val() || {});
    const updates = {};
    for (const p of ["users", "favorites", "user_collections", "user_submissions", "notifications", "submission_limits", "feedback_limits", "entitlements", "verified_exempt"]) updates[`${p}/${uid}`] = null;
    for (const id of Object.keys(await val(`favorites/${uid}`))) {
      await db.ref(`templates/${id}/favCount`).transaction((n) => (n > 0 ? n - 1 : n));
    }
    for (const id of Object.keys(await val(`user_collections/${uid}`))) updates[`collections/${id}`] = null;
    for (const id of await mine("submissions", "uid")) updates[`submissions/${id}`] = null;
    for (const id of await mine("feedback", "userId")) updates[`feedback/${id}`] = null;
    for (const id of await mine("templates", "authorUid")) { updates[`templates/${id}/authorUid`] = null; updates[`templates/${id}/authorName`] = null; }
    for (const id of Object.keys(await val("templates"))) updates[`copies/${id}/${uid}`] = null;
    await db.ref().update(updates);
    await getAuth().deleteUser(uid);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "internal" });
  }
});

const PORT = process.env.PORT || 10000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
