/* =====================================================
   IKLens — AI Prompt Enhancement Cloud Function
   Implements IKLens Premium Prompt Standard (IPPS) v1.0
   =====================================================
   IPPS IMPLEMENTATION MAP:
     §2  Title rules              → TITLE_RULES block + isGenericTitle()
     §3  Creative direction        → required section, non-empty check
     §4  Subject & identity        → identity section, adaptive
     §5  Outfit & appearance       → outfit section
     §6  Composition & camera      → composition section
     §7  Background & environment  → environment section
     §8  Lighting & colour         → lighting section
     §9  Typography                → typography section
     §10 Branding watermark        → SIGNATURE_CLAUSE (appended server-side)
                                     + sanitizeSections() strips model's own
     §11 Quality & technical       → quality section
     §12 Negative instructions     → restrictions section
     §13 Adaptive structure        → system prompt: DO NOT pad empty sections
     §14 Concept preservation      → preservedConcept + droppedDetails fields
     §15 Writing quality           → nonRepetitive QC axis
     §16 Enhancement rules         → "never invent" instruction + validation
     §17 QC checklist              → QC_SYSTEM with 6 mapped axes
     §18 Final standard            → all of the above, gated by qcPassed
   ===================================================== */

import { onRequest } from "firebase-functions/v2/https";
import { initializeApp } from "firebase-admin/app";
import { getDatabase } from "firebase-admin/database";
import { getAuth } from "firebase-admin/auth";

initializeApp();
const db = getDatabase();

const MODEL = "gemini-2.0-flash";
const MAX_PROMPT_CHARS = 2500;
const QC_PASS_TOTAL = 7;         // §17 — minimum average across 6 axes
const QC_PASS_CONCEPT = 8;       // §14 — concept preservation is non-negotiable
const QC_PASS_ACTIONABILITY = 7; // §17 — prompt must be usable, not just long

/* =====================================================
   §10 — IKLens Branding & Watermark (canonical, verbatim)
   Appended server-side. The model is FORBIDDEN from writing
   its own watermark instruction — see IPPS_SYSTEM rule 6.
   ===================================================== */
const SIGNATURE_CLAUSE =
  "Branding: Include the IKLens handwritten signature watermark — the exact text 'IKLens', " +
  "rendered as a small, elegant cursive signature in a visually suitable corner (default " +
  "bottom-right) that does not interfere with the main subject, in a colour appropriate to " +
  "the composition with subtle contrast, sophisticated, minimal and premium in style, clearly " +
  "recognizable without becoming distracting, integrated naturally into the visual design. " +
  "Do not replace the IKLens signature with any other brand name, logo or signature.";

/* =====================================================
   IPPS-encoded system prompt
   ===================================================== */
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
   as empty strings. Do NOT pad to fill slots. Examples:
     · Portrait photography → subject, identity (if reference), outfit,
       composition, environment, lighting, quality
     · Birthday posters     → identity (if reference), composition (collage
       layout), typography, environment, lighting, quality, restrictions
     · Product advertising  → subject (product), environment, lighting,
       quality, composition, restrictions
     · Wedding photography  → identity, outfit, composition, environment,
       lighting, quality
     · Architecture         → subject (building), environment, composition,
       lighting, quality
   Every prompt must start with a "creativeDirection" section that states
   the intended visual result (§3): overall concept, artistic direction,
   mood, photographic/illustrative style, aspect ratio, quality.

5. TITLE GENERATION (§2)
   Generate a unique, creative, memorable title that communicates the central
   concept and preserves the original idea. Sophisticated, artistic wording.
   Concise (under 60 characters preferred, hard limit 80). No keyword stuffing.
   FORBIDDEN title patterns (do not produce these or close variants):
     "Beautiful Portrait", "Amazing Picture", "Professional Photo",
     "Birthday Poster", "Man in Black Suit", "Beautiful Woman Portrait",
     "Nice Photo", "Good Picture", "Image", "Portrait", "Photo", "Poster".
   GOOD examples:
     "The Golden Age Birthday Editorial", "The Midnight Gentleman",
     "The Golden Hour Muse", "Ink & Ivory — A Bridal Study",
     "Chrome Cathedral: Architectural Study No. 4".
   The title must be different from the original title.

6. WATERMARK — FORBIDDEN (§10)
   Do NOT write any watermark, signature, branding or IKLens-logo instruction
   yourself, anywhere in any section. The watermark instruction is appended
   server-side after your output. If you include one, it will be stripped.

7. WRITING QUALITY (§15)
   Clear, professional English. Descriptive but purposeful. No repetition.
   No contradictions between sections (do not pair "golden hour" with "harsh
   noon sun", or "minimalist" with "ornate baroque detail"). Consistent
   terminology. Understandable to image-generation models.

8. OUTPUT FORMAT
   Return STRICT JSON matching the provided schema. No prose outside JSON.
   Keep the total assembled prompt under ${MAX_PROMPT_CHARS} characters.

=== QUALITY BAR (§11, §17) ===
Technical specs (aspect ratio, resolution, lens, depth of field) are only
appropriate when they serve the concept. Never pad technical parameters just
to sound sophisticated. Every prompt must be ready for practical image
generation the moment it is published.`;

/* =====================================================
   Generation schema — every section optional in practice,
   but required in shape so the model returns them all and
   leaves unused ones as empty strings (§13).
   ===================================================== */
const GENERATION_SCHEMA = {
  type: "OBJECT",
  properties: {
    detectedPromptType: { type: "STRING" },   // portrait|poster|product|wedding|architecture|illustration|other
    title: { type: "STRING" },
    sections: {
      type: "OBJECT",
      properties: {
        creativeDirection: { type: "STRING" }, // §3  always non-empty
        subject:           { type: "STRING" }, // §4, §5 – subject & physical
        identity:          { type: "STRING" }, // §4  only when reference involved
        outfit:            { type: "STRING" }, // §5
        composition:       { type: "STRING" }, // §6
        environment:       { type: "STRING" }, // §7
        lighting:          { type: "STRING" }, // §8
        typography:        { type: "STRING" }, // §9
        quality:           { type: "STRING" }, // §11
        restrictions:      { type: "STRING" }  // §12
      },
      required: [
        "creativeDirection", "subject", "identity", "outfit",
        "composition", "environment", "lighting", "typography",
        "quality", "restrictions"
      ]
    },
    preservedConcept: {                       // §14 — self-declared preservation
      type: "OBJECT",
      properties: {
        subject:  { type: "STRING" },
        setting:  { type: "STRING" },
        category: { type: "STRING" }
      },
      required: ["subject", "setting", "category"]
    },
    droppedDetails: { type: "ARRAY", items: { type: "STRING" } }, // §16
    confidence:     { type: "NUMBER" }
  },
  required: [
    "detectedPromptType", "title", "sections",
    "preservedConcept", "droppedDetails", "confidence"
  ]
};

/* =====================================================
   §17 — Quality Control checklist
   Each QC axis maps to one or more IPPS sections.
   ===================================================== */
const QC_SYSTEM = `You are a strict prompt reviewer for IKLens, enforcing the
IKLens Premium Prompt Standard (IPPS) v1.0. You will receive an ORIGINAL prompt
and an ENHANCED prompt. Score the enhanced prompt from 0 to 10 on each axis:

1. conceptFidelity (IPPS §14)      — Does it preserve the original subject,
                                     intent, setting, category and any supplied
                                     names/dates/text? Did it invent anything
                                     (fabricated name, date, place, feature)?
                                     A single fabrication caps this at 4.

2. visualDetail (IPPS §3, §6, §7)  — Is the creative direction clear? Are
                                     composition, subject arrangement and
                                     environment described with professional
                                     precision? Is it more than vague adjectives?

3. technicalCoherence (IPPS §8, §11, §12)
                                    — Are lighting, colour, quality and
                                     restrictions coherent with each other?
                                     No contradictions (e.g. "golden hour" +
                                     "harsh noon sun"). No arbitrary technical
                                     padding. Restrictions are relevant.

4. completeness (IPPS §13)         — Are all sections relevant to this concept
                                     present and non-empty? Is any key section
                                     missing (e.g. typography for a poster,
                                     identity for a reference portrait)? And
                                     conversely, are there empty/padded
                                     sections that shouldn't be there?

5. nonRepetitive (IPPS §15)        — No filler, no repeated wording, no
                                     keyword stuffing, no padding to appear
                                     sophisticated.

6. actionability (IPPS §17)        — Would an image-generation model produce a
                                     specific, correct image from this? Is it
                                     ready for practical generation?

Compute "total" as the average of the six scores (0–10). List concrete
"issues" as short strings. Return STRICT JSON only.`;

const QC_SCHEMA = {
  type: "OBJECT",
  properties: {
    scores: {
      type: "OBJECT",
      properties: {
        conceptFidelity:    { type: "NUMBER" },
        visualDetail:       { type: "NUMBER" },
        technicalCoherence: { type: "NUMBER" },
        completeness:       { type: "NUMBER" },
        nonRepetitive:      { type: "NUMBER" },
        actionability:      { type: "NUMBER" }
      },
      required: [
        "conceptFidelity", "visualDetail", "technicalCoherence",
        "completeness", "nonRepetitive", "actionability"
      ]
    },
    total:  { type: "NUMBER" },
    issues: { type: "ARRAY", items: { type: "STRING" } }
  },
  required: ["scores", "total", "issues"]
};

/* =====================================================
   HELPERS
   ===================================================== */
async function getGeminiKey() {
  const envKey = process.env.GEMINI_API_KEY;
  if (envKey && envKey.trim()) return envKey.trim();

  const snap = await db.ref("enhancerConfig/geminiKey").get();
  if (!snap.exists()) return null;
  const v = snap.val();
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

async function callGemini({ apiKey, system, user, schema, temperature = 0.35 }) {
  const url =
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${apiKey}`;

  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: user }] }],
    generationConfig: {
      temperature,
      responseMimeType: "application/json",
      responseSchema: schema
    }
  };

  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });

  if (!r.ok) {
    const raw = await r.text();
    let reason = `HTTP ${r.status}`;
    try {
      const j = JSON.parse(raw);
      reason = j?.error?.status || j?.error?.message || reason;
    } catch { /* ignore */ }
    const safe = String(reason).replace(apiKey, "[REDACTED]").slice(0, 200);
    const err = new Error(`Gemini ${r.status}: ${safe}`);
    err.geminiStatus = r.status;
    throw err;
  }

  const data = await r.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("Gemini returned no content");

  let parsed;
  try { parsed = JSON.parse(text); }
  catch { throw new Error("Gemini returned non-JSON"); }

  return {
    parsed,
    tokensIn:  data?.usageMetadata?.promptTokenCount || 0,
    tokensOut: data?.usageMetadata?.candidatesTokenCount || 0
  };
}

/* §10 — strip any watermark/signature/branding the model may have slipped in */
const WATERMARK_PATTERN = /(?:ik\s*lens|watermark|signature\s+of|brand\s+logo|branding)/i;

function sanitizeSections(sections) {
  const cleaned = {};
  for (const [key, raw] of Object.entries(sections || {})) {
    if (typeof raw !== "string") { cleaned[key] = ""; continue; }
    const sentences = raw.split(/(?<=[.!?])\s+/);
    const kept = sentences.filter(s => !WATERMARK_PATTERN.test(s));
    cleaned[key] = kept.join(" ").trim();
  }
  return cleaned;
}

/* Assemble the final prompt string with the canonical IPPS ordering */
const SECTION_ORDER = [
  ["creativeDirection", "Creative direction"],
  ["subject",           "Subject"],
  ["identity",          "Identity"],
  ["outfit",            "Outfit"],
  ["composition",       "Composition"],
  ["environment",       "Environment"],
  ["lighting",          "Lighting"],
  ["typography",        "Typography"],
  ["quality",           "Quality"],
  ["restrictions",      "Restrictions"]
];

function buildPromptText(rawSections) {
  const sections = sanitizeSections(rawSections);
  const lines = [];
  for (const [key, label] of SECTION_ORDER) {
    const v = (sections[key] || "").trim();
    if (v) lines.push(`${label}: ${v}`);
  }
  lines.push(SIGNATURE_CLAUSE);
  return { text: lines.join("\n"), sections };
}

/* §2 — generic title blocklist */
const GENERIC_TITLE_EXACT = new Set([
  "beautiful portrait", "amazing picture", "professional photo",
  "birthday poster", "man in black suit", "beautiful woman portrait",
  "nice photo", "good picture", "beautiful photo", "amazing photo",
  "image", "portrait", "picture", "photo", "poster", "template"
]);

function isGenericTitle(t) {
  const title = String(t || "").trim().toLowerCase();
  if (!title) return true;
  if (GENERIC_TITLE_EXACT.has(title)) return true;
  if (title.length < 6) return true;
  return false;
}

/* Validation — the gate before QC (§2, §3, §4, §10, §14, §16) */
function validateEnhanced(enh, tpl) {
  const issues = [];

  /* Title (§2) */
  const title = String(enh?.title || "").trim();
  if (!title) issues.push("missing title");
  else if (title.length > 80) issues.push("title too long");
  else if (isGenericTitle(title)) issues.push("generic title");
  else if (title.toLowerCase() === String(tpl.name || "").trim().toLowerCase()) {
    issues.push("title unchanged from original");
  }

  /* Creative direction must exist (§3) */
  if (!enh?.sections || typeof enh.sections !== "object") {
    issues.push("missing sections object");
    return { ok: false, issues, promptText: "", sections: {} };
  }

  const { text: promptText, sections } = buildPromptText(enh.sections);

  if (!String(sections.creativeDirection || "").trim()) {
    issues.push("creativeDirection is empty (IPPS §3)");
  }
  if (!String(sections.subject || "").trim()) {
    issues.push("subject is empty (IPPS §4)");
  }

  /* Length cap */
  if (promptText.length > MAX_PROMPT_CHARS + SIGNATURE_CLAUSE.length + 40) {
    issues.push("assembled prompt exceeds max length");
  }

  /* §16 — fabrication guard: model must self-report drops */
  if (!Array.isArray(enh?.droppedDetails)) {
    issues.push("droppedDetails missing");
  }

  /* Confidence */
  if (enh?.confidence != null && enh.confidence < 0.55) {
    issues.push("low self-reported confidence");
  }

  return { ok: issues.length === 0, issues, promptText, sections };
}

/* §17 — QC gate */
function isQcPassed(qc) {
  if (!qc || typeof qc.total !== "number") return false;
  if (qc.total < QC_PASS_TOTAL) return false;
  const s = qc.scores || {};
  if (typeof s.conceptFidelity === "number" && s.conceptFidelity < QC_PASS_CONCEPT) {
    return false;
  }
  if (typeof s.actionability === "number" && s.actionability < QC_PASS_ACTIONABILITY) {
    return false;
  }
  return true;
}

/* One enhancement attempt (generate + QC). Returns a self-contained result. */
async function tryEnhance({ apiKey, tpl, priorFeedback = null }) {
  const baseMsg =
    `<original_category>${tpl.category || "unknown"}</original_category>
<original_title>${tpl.name || ""}</original_title>
<original_prompt>${tpl.prompt || ""}</original_prompt>`;

  const userMsg = priorFeedback && priorFeedback.length
    ? `${baseMsg}

<retry_feedback>
Your previous attempt failed review with these issues:
${priorFeedback.map(x => `- ${x}`).join("\n")}
Fix every issue above and return a corrected version.
</retry_feedback>`
    : baseMsg;

  const gen = await callGemini({
    apiKey,
    system: IPPS_SYSTEM,
    user: userMsg,
    schema: GENERATION_SCHEMA,
    temperature: priorFeedback ? 0.25 : 0.35
  });

  const validation = validateEnhanced(gen.parsed, tpl);

  if (!validation.ok) {
    return { stage: "validation", gen, validation, qc: null, qcPassed: false };
  }

  const qcUser =
    `<original>${tpl.prompt || ""}</original>
<enhanced>${validation.promptText}</enhanced>`;

  let qc;
  try {
    qc = await callGemini({
      apiKey,
      system: QC_SYSTEM,
      user: qcUser,
      schema: QC_SCHEMA,
      temperature: 0.1
    });
  } catch (e) {
    qc = {
      parsed: { scores: {}, total: 0, issues: ["qc_failed_to_run"] },
      tokensIn: 0,
      tokensOut: 0
    };
  }

  const qcPassed = isQcPassed(qc.parsed);
  return {
    stage: qcPassed ? "passed" : "qc",
    gen, validation, qc, qcPassed
  };
}

/* =====================================================
   Main handler
   ===================================================== */
export const enhanceTemplate = onRequest(
  {
    cors: true,
    timeoutSeconds: 120,
    memory: "512MiB",
    region: "us-central1"
  },
  async (req, res) => {
    try {
      /* ---------- 1. AUTH ---------- */
      const authHeader = req.headers.authorization || "";
      if (!authHeader.startsWith("Bearer ")) {
        return res.status(401).json({ error: "unauthorized" });
      }
      let uid;
      try {
        const decoded = await getAuth().verifyIdToken(authHeader.slice(7));
        uid = decoded.uid;
      } catch {
        return res.status(401).json({ error: "invalid_token" });
      }
      const adminSnap = await db.ref(`admins/${uid}`).get();
      if (!adminSnap.exists() || adminSnap.val() !== true) {
        return res.status(403).json({ error: "not_admin" });
      }

      /* ---------- 2. INPUT ---------- */
      const body = req.body || {};
      const { templateId, force = false, dryRun = false } = body;
      if (!templateId) {
        return res.status(400).json({ error: "templateId_required" });
      }

      const tplSnap = await db.ref(`templates/${templateId}`).get();
      if (!tplSnap.exists()) {
        return res.status(404).json({ error: "template_not_found" });
      }
      const tpl = tplSnap.val();

      /* ---------- 3. IDEMPOTENCY ---------- */
      if (!force && !dryRun) {
        const cur = await db.ref(`promptEnhancements/${templateId}/current`).get();
        if (cur.exists()) {
          return res.json({ ok: true, skipped: true, versionId: cur.val() });
        }
      }

      /* ---------- 4. API KEY ---------- */
      const apiKey = await getGeminiKey();
      if (!apiKey) {
        return res.status(400).json({
          error: "no_api_key",
          message: "Set your Gemini API key in the Enhancer tab."
        });
      }

      /* ---------- 5. ENHANCE (with IPPS §17 retry-once-with-feedback) ---------- */
      let attempt;
      try {
        attempt = await tryEnhance({ apiKey, tpl });
      } catch (e) {
        if (e.geminiStatus === 400 || e.geminiStatus === 403) {
          return res.status(400).json({
            error: "invalid_api_key",
            message: "The Gemini API key was rejected. Check or replace it."
          });
        }
        if (e.geminiStatus === 429) {
          return res.status(429).json({
            error: "rate_limited",
            message: "Gemini rate limit hit. Retry in a moment."
          });
        }
        return res.status(502).json({
          error: "generation_failed",
          detail: String(e.message || e)
        });
      }

      /* Retry once with combined validation + QC feedback if first attempt failed */
      if (!attempt.qcPassed) {
        const feedback = [
          ...(attempt.validation?.issues || []),
          ...(attempt.qc?.parsed?.issues || [])
        ].filter(Boolean);

        if (feedback.length) {
          console.log(
            `[IPPS] retry ${templateId} — stage=${attempt.stage} issues=${JSON.stringify(feedback)}`
          );
          try {
            const retry = await tryEnhance({ apiKey, tpl, priorFeedback: feedback });
            /* Keep the retry only if it made things strictly better */
            if (retry.qcPassed || retry.stage !== "validation") {
              attempt = retry;
            }
          } catch (e) {
            console.warn("[IPPS] retry failed, using first attempt:", e.message);
          }
        }
      }

      /* If still invalid, hard-fail (nothing to write) */
      if (!attempt.validation?.ok) {
        return res.status(422).json({
          error: "validation_failed",
          issues: attempt.validation?.issues || [],
          enhanced: attempt.gen?.parsed
        });
      }

      const enhanced = attempt.gen.parsed;
      const { text: promptText, sections } = attempt.validation;
      const qc = attempt.qc?.parsed || { scores: {}, total: 0, issues: [] };
      const qcPassed = attempt.qcPassed;

      /* ---------- 6. WRITE STAGED VERSION ---------- */
      const versionId = db
        .ref(`promptEnhancements/${templateId}/versions`)
        .push().key;

      const now = Date.now();
      const versionData = {
        templateId,
        ippsVersion: "1.0",

        /* §14 — original snapshot for restore */
        originalTitle:  tpl.name || "",
        originalPrompt: tpl.prompt || "",

        /* IPPS output */
        detectedPromptType: enhanced.detectedPromptType || "other",
        enhancedTitle:      enhanced.title,
        enhancedPrompt:     promptText,          // assembled, with canonical watermark
        sections,                                // sanitized sections
        preservedConcept:   enhanced.preservedConcept || null,
        droppedDetails:     enhanced.droppedDetails || [],

        /* provenance */
        category:  tpl.category || "",
        model:     MODEL,
        tokensIn:  (attempt.gen.tokensIn || 0) + (attempt.qc?.tokensIn || 0),
        tokensOut: (attempt.gen.tokensOut || 0) + (attempt.qc?.tokensOut || 0),
        attempts:  attempt.stage === "passed" && !qc.issues?.length ? 1 : 2,

        /* QC (§17) */
        qc: {
          ...qc,
          threshold:        QC_PASS_TOTAL,
          conceptThreshold: QC_PASS_CONCEPT,
          passed:           qcPassed
        },

        /* state — approval gate (§14, §17) */
        status:    qcPassed ? "awaiting_approval" : "qc_failed",
        createdAt: now,
        createdBy: uid
      };

      if (!dryRun) {
        const updates = {};
        updates[`promptEnhancements/${templateId}/versions/${versionId}`] = versionData;
        /* Only promote to "current" if QC passed — failed versions stay in history */
        if (qcPassed) {
          updates[`promptEnhancements/${templateId}/current`] = versionId;
        }
        await db.ref().update(updates);
      }

      return res.json({
        ok: true,
        dryRun,
        templateId,
        versionId,
        qcPassed,
        qc,
        enhanced: {
          title:              enhanced.title,
          prompt:             promptText,
          sections,
          detectedPromptType: enhanced.detectedPromptType || "other",
          preservedConcept:   enhanced.preservedConcept || null,
          droppedDetails:     enhanced.droppedDetails || [],
          confidence:         enhanced.confidence
        }
      });
    } catch (e) {
      console.error("[enhanceTemplate]", e);
      return res.status(500).json({
        error: "internal",
        detail: String(e.message || e)
      });
    }
  }
);

