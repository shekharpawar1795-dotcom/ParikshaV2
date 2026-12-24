import React, { useState } from "react";
import { types, question } from "../../shared/domain.js";
const letters = "ABCDEFGHIJ".split("");
export const blank = () => ({ en: "", mr: "", img: "" });
export const tf = () => [
  { ...blank(), en: "True", mr: "बरोबर" },
  { ...blank(), en: "False", mr: "चूक" },
];
export const empty = () => ({
  ...blank(),
  type: "MCQ",
  options: Array.from({ length: 4 }, blank),
  answer: "",
  explanation: blank(),
  rule: {},
  subject: "",
  topic: "",
  tolerance: 0,
});
export async function upload(file, api) {
  if (
    !file ||
    file.size > 5000000 ||
    !/^image\/(png|jpeg|webp)$/.test(file.type)
  )
    throw Error("Use JPG, PNG or WebP up to 5 MB");
  return (await api("admin/image", file)).url;
}
const fields = [
  "Type",
  "EN",
  "MR",
  "Image",
  ...letters.flatMap((l) => [l + "_EN", l + "_MR", l + "_Image"]),
  "Answer",
  "Explanation_EN",
  "Explanation_MR",
  "Explanation_Image",
  "Subject",
  "Topic",
  "Marks",
  "Penalty",
  "Unit",
  "Method",
  "Tolerance",
];
function preset(mode) {
  return Object.fromEntries(
    fields.map((k) => [
      k,
      /^[G-J]_/.test(k) ||
      k === "F_EN" ||
      k === "F_MR" ||
      k === "F_Image" ||
      k === "E_EN" ||
      k === "E_MR" ||
      k === "E_Image" ||
      (mode === "Excel" && k.includes("Image")) ||
      (mode === "Image questions" && /^[A-J]_Image/.test(k))
        ? ""
        : k,
    ]),
  );
}
export default function Importer({ api, bank, p, add, run }) {
  const [mode, M] = useState("Excel"),
    [map, H] = useState(preset("Excel")),
    [name, N] = useState(""),
    [files, F] = useState<File[]>([]);
  const columns = Object.keys(map).filter((k) => map[k]);
  async function workbook(exportRows) {
    const { default: Excel } = await import("exceljs");
    const wb = new Excel.Workbook(),
      ws = wb.addWorksheet("Questions");
    ws.columns = columns.map((k) => ({ header: map[k], key: k, width: 24 }));
    ws.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    ws.getRow(1).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF006B58" },
    };
    ws.views = [{ state: "frozen", ySplit: 1 }];
    if (exportRows)
      for (const q of p.questions) {
        const row = {
          Type: q.type,
          EN: q.en,
          MR: q.mr,
          Image: q.img,
          Answer: q.answer,
          Explanation_EN: q.explanation.en,
          Explanation_MR: q.explanation.mr,
          Explanation_Image: q.explanation.img,
          Subject: q.subject,
          Topic: q.topic,
          Marks: q.rule.marks,
          Penalty: q.rule.negative,
          Unit: q.rule.unit,
          Method: q.rule.method,
          Tolerance: q.tolerance,
        };
        q.options.forEach((o, i) =>
          Object.assign(row, {
            [letters[i] + "_EN"]: o.en,
            [letters[i] + "_MR"]: o.mr,
            [letters[i] + "_Image"]: o.img,
          }),
        );
        ws.addRow(row);
      }
    if (map.Type)
      for (let i = 2; i <= 501; i++)
        ws.getCell(i, ws.getColumn("Type").number).dataValidation = {
          type: "list",
          formulae: ['"' + types.join(",") + '"'],
        };
    const a = document.createElement("a");
    a.download = mode + ".xlsx";
    a.href = URL.createObjectURL(new Blob([await wb.xlsx.writeBuffer()]));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  async function read() {
    const [{ default: Excel }, { default: Zip }] = await Promise.all([
      import("exceljs"),
      import("jszip"),
    ]);
    const wb = new Excel.Workbook(),
      media = new Map<string, File>(),
      urls = new Map(),
      sheets = [];
    for (const file of files) {
      if (file.size > 30000000) throw Error("Maximum file size is 30 MB");
      if (/\.zip$/i.test(file.name)) {
        const zip = await Zip.loadAsync(file);
        const entries = Object.values(zip.files).filter((f) => !f.dir);
        if (
          entries.length > 1001 ||
          entries.reduce((a, f) => a + (f as any)._data.uncompressedSize, 0) >
            100000000
        )
          throw Error("ZIP too large");
        for (const f of entries) {
          const n = f.name.split("/").pop();
          if (/\.xlsx$/i.test(n)) sheets.push(await f.async("arraybuffer"));
          else if (/\.(png|webp|jpe?g)$/i.test(n))
            media.set(
              n,
              new File([await f.async("blob")], n, {
                type:
                  "image/" +
                  n.split(".").pop().toLowerCase().replace("jpg", "jpeg"),
              }),
            );
        }
      } else if (/\.xlsx$/i.test(file.name))
        sheets.push(await file.arrayBuffer());
      else media.set(file.name, file);
    }
    if (sheets.length !== 1)
      throw Error("Choose one .xlsx file with optional images");
    await wb.xlsx.load(sheets[0]);
    const ws = wb.worksheets[0],
      headers = {};
    ws.getRow(1).eachCell((c, k) => (headers[c.text.trim()] = k));
    if (!headers[map.Type] || !headers[map.Answer])
      throw Error("Map the Type and Answer columns");
    if (ws.rowCount > 501) throw Error("Maximum 500 questions per test");
    async function image(v) {
      if (!v || v.startsWith("/api/media/")) return v;
      if (!media.has(v)) throw Error("Missing image " + v);
      if (!urls.has(v)) urls.set(v, await upload(media.get(v), api));
      return urls.get(v);
    }
    const rows = [];
    for (let i = 2; i <= ws.rowCount; i++) {
      const r = ws.getRow(i);
      if (!r.hasValues) continue;
      const get = (k) =>
        map[k] && headers[map[k]] ? r.getCell(headers[map[k]]).text.trim() : "";
      const q: any = empty();
      q.type = get("Type").toUpperCase();
      q.en = get("EN");
      q.mr = get("MR");
      q.img = await image(get("Image"));
      q.answer = get("Answer");
      if (!["FILL_BLANK", "NUMERIC"].includes(q.type))
        q.answer = q.answer.toUpperCase().replace(/\s/g, "");
      q.subject = get("Subject");
      q.topic = get("Topic");
      q.tolerance = Number(get("Tolerance"));
      q.explanation = {
        en: get("Explanation_EN"),
        mr: get("Explanation_MR"),
        img: await image(get("Explanation_Image")),
      };
      q.options = [];
      for (const l of letters) {
        const o = {
          en: get(l + "_EN"),
          mr: get(l + "_MR"),
          img: await image(get(l + "_Image")),
        };
        if (o.en || o.mr || o.img) {
          if (q.options.length !== letters.indexOf(l))
            throw Error("Option gap at row " + i);
          q.options.push(o);
        }
      }
      if (q.type === "TRUE_FALSE") {
        q.options = tf();
        q.answer = { TRUE: "A", FALSE: "B" }[q.answer] || q.answer;
      }
      if (get("Marks")) q.rule.marks = Number(get("Marks"));
      if (get("Penalty")) q.rule.negative = Number(get("Penalty"));
      if (get("Unit")) q.rule.unit = get("Unit");
      if (get("Method")) q.rule.method = get("Method");
      rows.push(q);
    }
    if (!rows.length) throw Error("No questions found");
    add(rows);
  }
  return (
    <article className="stack">
      <div className="row">
        {["Excel", "Image questions", "Image options", "Universal"].map((x) => (
          <button
            key={x}
            className={mode === x ? "" : "outline"}
            onClick={() => {
              M(x);
              H(preset(x));
            }}
          >
            {x}
          </button>
        ))}
      </div>
      <div>
        Enter {types.join(", ")} under Type. Use A or A,C for choices and TRUE
        or FALSE for true/false. Include an explanation. Use image filenames
        with the workbook or reuse an exported image reference from this
        database. Blank marks inherit defaults.
      </div>
      <details>
        <summary>Customise Excel columns & templates</summary>
        <p>
          Rename to match your file. Clear a field to omit it. Keep Type and
          Answer.
        </p>
        <div className="fields">
          {fields.map((k) => (
            <label key={k}>
              {k}
              <input
                value={map[k]}
                onChange={(e) => H({ ...map, [k]: e.target.value })}
              />
            </label>
          ))}
        </div>
        <div className="row">
          <input
            placeholder="Template name"
            value={name}
            onChange={(e) => N(e.target.value)}
          />
          <button
            disabled={!name}
            onClick={() =>
              run(async () => {
                await api("admin/template", {
                  name,
                  data: JSON.stringify(map),
                });
                bank.templates = [
                  ...bank.templates.filter((t) => t.name !== name),
                  { name, data: JSON.stringify(map) },
                ];
              })
            }
          >
            Save template
          </button>
          {bank.templates.map((t) => (
            <button
              key={t.name}
              className="outline"
              onClick={() => {
                H(JSON.parse(t.data));
                N(t.name);
              }}
            >
              {t.name}
            </button>
          ))}
        </div>
      </details>
      <div className="row">
        <button className="outline" onClick={() => run(() => workbook(false))}>
          Download template
        </button>
        <button className="outline" onClick={() => run(() => workbook(true))}>
          Export selected columns
        </button>
      </div>
      <input
        type="file"
        multiple
        accept=".xlsx,.zip,.jpg,.jpeg,.png,.webp"
        onChange={(e) => F(Array.from(e.target.files))}
      />
      <button disabled={!files.length} onClick={() => run(read)}>
        Import for review
      </button>
    </article>
  );
}
