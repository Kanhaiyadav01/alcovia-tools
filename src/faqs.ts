import { ToolError } from "./auth.js";
import { now, type Store } from "./store.js";
import { z } from "zod";

type FAQ = Store["faqs"][number];
const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

// Match distinctive concepts only. Common words like "session" alone are ambiguous.
const topics: Record<string, RegExp> = {
  general: /^(what is (the )?)?(alcovia )?(program(me)?|overview)$|^what is alcovia$/,
  reschedule:
    /\breschedul\w*|\brebook\w*|\b(move|shift|postpone|change)\b.*\b(session|appointment|booking|time|slot|date)s?\b|\bsessions?\b.*\b(move|shift|postpone|change|notice)\b/,
  refund: /\brefund\w*|\bmoney back\b/,
  duration:
    /\b(duration|length|how long|minutes)\b.*\b(mentor|session|check in)s?\b|\b(mentor|session|check in)s?\b.*\b(duration|length|last|minutes|long)\b/,
  missed: /\b(miss|missed|misses|skip|no show)\b.*\bsessions?\b|\bsession missed\b/,
  contact: /\b(contact|reach|message|talk to)\b.*\bcoach\b|\bcoach (contact|reply)\b/,
  report: /\b(progress reports?|parent reports?|monthly reports?)\b/,
  download: /\b(download|install)\b.*\bapp\b|\bapp (download|installation|link)\b/,
  workshop: /\bworkshops?\b/,
  mentor:
    /\b(change|switch|replace|different|new)\b.*\bmentors?\b(?! (session|appointment|time|slot))|\bmentor (change|switch)\b/,
  pause: /\b(pause\w*|put on hold|freeze)\b/,
  roadmap: /\broadmaps?\b/,
  tracking: /\b(track\w*|monitor\w*|log\w*)\b.*\bprogress\b|\bprogress (is )?(track\w*|monitor\w*|log\w*)\b/,
  payment: /\b(pay|payments?|upi|instal+ments?|credit cards?|debit cards?)\b/,
  sibling: /\b(siblings?|second child)\b/,
  winter:
    /\b(winter|holiday|christmas|new year) (break|holidays?|sessions?|schedule|closure)\b|\b(sessions?|break) .*?(winter|holiday|christmas|new year)\b|^holidays?$/,
  privacy: /\b(privacy|data protection|student data|data privacy|personal data)\b/,
  retention: /\b(retention|renewal)\b/,
  escalation: /\b(escalat\w*|sla)\b/,
  support: /\b(whatsapp|support hours)\b/,
  certificate: /\bcertificat\w*/,
  university: /\b(university|college|admission)\b/,
};

function matches(s: string) {
  return Object.keys(topics).filter((key) => topics[key].test(s));
}

export function search(db: Store, query: string, coach: boolean) {
  const latest = new Map<string, FAQ>();
  for (const faq of db.faqs) {
    if (faq.audience !== "all" && !(coach && faq.audience === "internal")) continue;
    if (!z.iso.date().safeParse(faq.updated_at).success || Date.parse(faq.updated_at) > now) continue;
    const key = normalize(faq.question);
    const prior = latest.get(key);
    if (!prior || prior.updated_at < faq.updated_at) latest.set(key, faq);
  }
  const q = normalize(query);
  const exact = latest.get(q);
  // "How long before a session can I reschedule?" asks about notice, not duration.
  const wording = q.replace(/\bmentor sessions?\b/g, "session").replace(/\bhow long before\b/g, "before");
  const intent = matches(wording);
  if (!coach && (intent.includes("retention") || intent.includes("escalation"))) {
    throw new ToolError("not_found", "No accessible FAQ answers that question.");
  }
  const results = exact
    ? [exact]
    : [...latest.values()].filter((faq) => intent.some((key) => topics[key].test(normalize(faq.question))));
  if (!results.length) throw new ToolError("not_found", "No accessible FAQ answers that question.");
  if (results.length > 1) throw new ToolError("needs_clarification", "Please ask about one specific policy.");
  return {
    results: results.map(({ faq_id, question, answer, updated_at }) => ({
      faq_id,
      question,
      answer,
      updated_at,
    })),
  };
}
