import { z } from "zod";
const str = z.string().trim().max(8000),
  required = str.min(1),
  url = z
    .string()
    .regex(
      /^(?:\/api\/media\/(?:[a-f0-9-]{36}|[a-f0-9]{64}))?$/,
      "Use an uploaded image",
    )
    .max(500);
const number = z.number().nonnegative().max(10000);
export const types = [
  "MCQ",
  "MULTIPLE",
  "TRUE_FALSE",
  "NUMERIC",
  "FILL_BLANK",
  "MATCH",
  "STATEMENT",
];
export const methods = [
  "Exact",
  "Partial",
  "Per option",
  "Partial without penalty",
];
const rules = {
  marks: number.positive(),
  negative: number,
  unit: z.enum(["%", "Fixed", "1/n", "Off"]),
  method: z.enum(methods),
};
const override = z.object(rules).partial();
const content = z.object({ en: str, mr: str, img: url });
export const question = content
  .extend({
    bankId: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    type: z.enum(types),
    options: z.array(content).max(10),
    answer: required,
    explanation: content,
    rule: override,
    subject: str,
    topic: str,
    tolerance: number,
  })
  .superRefine((q, c) => {
    const bad = (message) => c.addIssue({ code: "custom", message });
    if (!q.en && !q.mr && !q.img) bad("Missing question");
    if (!q.explanation.en && !q.explanation.mr && !q.explanation.img)
      bad("Add an explanation");
    if (["NUMERIC", "FILL_BLANK"].includes(q.type) && q.options.length)
      bad("Remove options for typed answers");
    if (q.type === "NUMERIC") {
      if (!Number.isFinite(Number(q.answer))) bad("Expected a number");
      return;
    }
    if (q.type === "FILL_BLANK") {
      if (q.answer.length > 200) bad("Answer exceeds 200 characters");
      return;
    }
    if (q.options.length < 2 || q.options.some((o) => !o.en && !o.mr && !o.img))
      bad("Missing option");
    if (q.type === "TRUE_FALSE" && q.options.length !== 2)
      bad("Expected two options");
    const keys = q.answer.split(",");
    if (
      keys.some(
        (k) => !/^([A-J])$/.test(k) || k.charCodeAt(0) - 65 >= q.options.length,
      ) ||
      new Set(keys).size !== keys.length ||
      (q.type !== "MULTIPLE" && keys.length !== 1)
    )
      bad("Invalid answer key");
  });
export const series = z
  .object({
    id: z.string().regex(/^[a-z0-9-]{1,60}$/),
    version: z.number().int().nonnegative(),
    name: required.max(120),
    category: required.max(60),
    price: number.multipleOf(0.01),
    validityDays: z.number().int().min(0).max(36500).default(0),
    published: z.boolean(),
    rule: z.object(rules),
    papers: z
      .array(
        z.object({
          id: required.max(80),
          name: required.max(150),
          minutes: z.number().int().min(1).max(600),
          instructions: required,
          mr: str,
          rule: override,
          questions: z.array(question).min(1).max(500),
        }),
      )
      .min(1)
      .max(100),
  })
  .superRefine((s, c) => {
    if (new Set(s.papers.map((p) => p.id)).size !== s.papers.length)
      c.addIssue({ code: "custom", message: "Duplicate paper" });
    for (const p of s.papers)
      for (const q of p.questions) {
        const r = { ...s.rule, ...p.rule, ...q.rule };
        if (
          (r.unit === "1/n" && r.negative < 1) ||
          (r.unit === "%" && r.negative > 100)
        )
          c.addIssue({ code: "custom", message: "Invalid penalty" });
      }
  });
export function resolve(s, p) {
  return p.questions.map((q) => {
    const r = { ...s.rule, ...p.rule, ...q.rule };
    const penalty =
      r.unit === "Off"
        ? 0
        : r.unit === "%"
          ? (r.marks * r.negative) / 100
          : r.unit === "1/n"
            ? r.marks / r.negative
            : r.negative;
    return {
      ...q,
      rule: {
        marks: r.marks,
        penalty:
          q.type === "MULTIPLE" && r.method === "Partial without penalty"
            ? 0
            : penalty,
        method: q.type === "MULTIPLE" ? r.method : "Exact",
      },
    };
  });
}
export function grade(q, value = "") {
  const { marks, penalty, method } = q.rule;
  const v = value.trim().toLowerCase();
  if (!v) return 0;
  const key = q.answer.toLowerCase();
  if (q.type === "NUMERIC")
    return Number.isFinite(+v) && Math.abs(+v - Number(key)) <= q.tolerance
      ? marks
      : -penalty;
  if (q.type !== "MULTIPLE") return v === key ? marks : -penalty;
  const correct = key.split(","),
    selected = [...new Set(v.split(","))];
  const hits = selected.filter((k) => correct.includes(k)).length,
    wrong = selected.length - hits;
  if (method === "Exact")
    return wrong || hits !== correct.length ? -penalty : marks;
  if (wrong && method !== "Per option")
    return method === "Partial" ? -penalty : 0;
  return Math.max(-penalty, (marks * hits) / correct.length - wrong * penalty);
}
