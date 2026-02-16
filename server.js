import 'dotenv/config';
import express from 'express';
import axios from 'axios';
import { google } from 'googleapis';

const app = express();
app.use(express.json());

// ------------------------
// Config sanity checks
// ------------------------
const REQUIRED = [
  'VERIFY_TOKEN',
  'WHATSAPP_TOKEN',
  'PHONE_NUMBER_ID',
  'SHEET_ID',
  'GOOGLE_CLIENT_EMAIL',
  'GOOGLE_PRIVATE_KEY'
];

for (const k of REQUIRED) {
  if (!process.env[k] || String(process.env[k]).trim() === '') {
    console.warn(`[WARN] Missing env var: ${k}`);
  }
}

// ------------------------
// Google Sheets Auth
// ------------------------
const auth = new google.auth.JWT(
  process.env.GOOGLE_CLIENT_EMAIL,
  null,
  (process.env.GOOGLE_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
  ['https://www.googleapis.com/auth/spreadsheets.readonly']
);

const sheets = google.sheets({ version: 'v4', auth });

// ------------------------
// Helpers
// ------------------------
function normalize(s) {
  return String(s ?? '').trim();
}

function isNumericOnly(text) {
  return /^[0-9]+$/.test(text.trim());
}

function parseQuery(text) {
  const t = (text || '').trim();
  if (!t) return { type: 'empty' };
  if (t.toLowerCase() === 'help') return { type: 'help' };

  // Numeric => PartNo exact
  if (isNumericOnly(t)) return { type: 'partno', partNo: t };

  // Machine + keyword (first token looks like STI-17 / HEXA-10 / ICOS-25 / etc.)
  const parts = t.split(/\s+/);
  const first = (parts[0] || '').toUpperCase();
  const machineLike =
    /^[A-Z]+-?\d+$/i.test(first) ||
    /^STI-\d+$/i.test(first) ||
    /^HEXA-\d+$/i.test(first) ||
    /^ICOS-\d+$/i.test(first) ||
    /^KRYPTON-\d+$/i.test(first);

  if (machineLike && parts.length > 1) {
    return { type: 'machine_keyword', machine: first, keyword: parts.slice(1).join(' ') };
  }

  // Otherwise keyword search
  return { type: 'keyword', keyword: t };
}

async function readPartsFromSheet() {
  // Reads Parts!A:G (7 columns)
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: process.env.SHEET_ID,
    range: 'Parts!A:G'
  });

  const rows = res.data.values || [];
  if (rows.length < 2) return [];

  const headers = rows[0].map(h => normalize(h));
  const dataRows = rows.slice(1);

  // Map each row to object by headers
  return dataRows.map(r => {
    const obj = {};
    headers.forEach((h, i) => (obj[h] = normalize(r[i] ?? '')));
    return obj;
  });
}

function formatOne(part) {
  return [
    `✅ PartNo: ${part.PartNo || '-'}`,
    `Desc: ${part.Description || '-'}`,
    `Machine: ${part.Machine || '-'}`,
    `Material: ${part.Material || '-'}`,
    `Price: ${part.Price || '-'}`,
    `Stock: ${part.Stock || '-'}`,
    `Loc: ${part.Location || '-'}`
  ].join('\n');
}

function formatList(list, title) {
  const lines = [title];
  list.forEach((p, idx) => {
    lines.push(
      `${idx + 1}) ${p.PartNo || '-'} | ${p.Description || '-'} | ${p.Machine || '-'} | Stock:${p.Stock || '-'} | Loc:${p.Location || '-'}`
    );
  });
  lines.push(`\nTip: Full details mate PartNo moklo (example: 12456).`);
  return lines.join('\n');
}

async function sendWhatsAppText(to, body) {
  const url = `https://graph.facebook.com/v19.0/${process.env.PHONE_NUMBER_ID}/messages`;
  await axios.post(
    url,
    {
      messaging_product: 'whatsapp',
      to,
      type: 'text',
      text: { body }
    },
    {
      headers: {
        Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`,
        'Content-Type': 'application/json'
      }
    }
  );
}

// ------------------------
// Webhook Verify (Meta GET)
// ------------------------
app.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === process.env.VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

// ------------------------
// Webhook Receive (Meta POST)
// ------------------------
app.post('/webhook', async (req, res) => {
  try {
    const entry = req.body?.entry?.[0];
    const change = entry?.changes?.[0];
    const value = change?.value;

    const message = value?.messages?.[0];
    if (!message) return res.sendStatus(200);

    const from = message.from; // user phone number (string)
    const text = message?.text?.body || '';
    const q = parseQuery(text);

    const parts = await readPartsFromSheet();

    // HELP
    if (q.type === 'help' || q.type === 'empty') {
      const help = [
        `🤖 Spare Parts Bot Commands:`,
        `1) PartNo: "12456"`,
        `2) Keyword: "sensor"`,
        `3) Machine + Keyword: "STI-17 sensor"`,
        `4) help`
      ].join('\n');
      await sendWhatsAppText(from, help);
      return res.sendStatus(200);
    }

    // PartNo exact
    if (q.type === 'partno') {
      const found = parts.find(p => (p.PartNo || '').toLowerCase() === q.partNo.toLowerCase());
      if (!found) {
        await sendWhatsAppText(from, `❌ PartNo ${q.partNo} not found.\nTry keyword (example: sensor)`);
      } else {
        await sendWhatsAppText(from, formatOne(found));
      }
      return res.sendStatus(200);
    }

    // Machine + keyword
    if (q.type === 'machine_keyword') {
      const machine = q.machine.toLowerCase();
      const kw = q.keyword.toLowerCase();

      const matches = parts
        .filter(p =>
          (p.Machine || '').toLowerCase().includes(machine) &&
          (
            (p.Description || '').toLowerCase().includes(kw) ||
            (p.PartNo || '').toLowerCase().includes(kw) ||
            (p.Material || '').toLowerCase().includes(kw) ||
            (p.Location || '').toLowerCase().includes(kw)
          )
        )
        .slice(0, 5);

      if (matches.length === 0) {
        await sendWhatsAppText(from, `❌ No match for "${q.machine} ${q.keyword}".\nTry only keyword (sensor)`);
      } else if (matches.length === 1) {
        await sendWhatsAppText(from, formatOne(matches[0]));
      } else {
        await sendWhatsAppText(from, formatList(matches, `🔎 Matches for "${q.machine} ${q.keyword}" (top ${matches.length})`));
      }
      return res.sendStatus(200);
    }

    // Keyword search
    if (q.type === 'keyword') {
      const kw = q.keyword.toLowerCase();
      const matches = parts
        .filter(p =>
          (p.Description || '').toLowerCase().includes(kw) ||
          (p.PartNo || '').toLowerCase().includes(kw) ||
          (p.Machine || '').toLowerCase().includes(kw) ||
          (p.Material || '').toLowerCase().includes(kw) ||
          (p.Location || '').toLowerCase().includes(kw)
        )
        .slice(0, 5);

      if (matches.length === 0) {
        await sendWhatsAppText(from, `❌ No match for "${q.keyword}".\nTry another keyword or PartNo.`);
      } else if (matches.length === 1) {
        await sendWhatsAppText(from, formatOne(matches[0]));
      } else {
        await sendWhatsAppText(from, formatList(matches, `🔎 Matches for "${q.keyword}" (top ${matches.length})`));
      }
      return res.sendStatus(200);
    }

    return res.sendStatus(200);
  } catch (err) {
    console.error(err?.response?.data || err.message);
    return res.sendStatus(200);
  }
});

// Health check
app.get('/', (req, res) => res.status(200).send('OK'));

app.listen(process.env.PORT || 3000, () => {
  console.log(`Bot running on port ${process.env.PORT || 3000}`);
});
