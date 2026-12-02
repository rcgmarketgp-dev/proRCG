import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface InlineImageInput {
  mimeType: string;
  data: string;
}

interface CaptionRequestBody {
  lang?: 'fa' | 'en';
  machineTitle?: string;
  machineId?: string;
  statusLabel?: string;
  hidePrice?: boolean;
  template?: string;
  values?: Record<string, string | number | boolean>;
  selectedSpecs?: Array<{ label: string; value: string }>;
  notes?: string[];
  images?: InlineImageInput[];
  company?: {
    name?: string;
    phone?: string;
    address?: string;
    website?: string;
  };
}

interface AnalyzeColumnInput {
  key: string;
  labelFa: string;
  labelEn: string;
  type: string;
  options?: string[];
}

interface AnalyzeRequestBody {
  lang?: 'fa' | 'en';
  mode?: 'fill_specs' | 'inspection_note';
  currentValues?: Record<string, string | number | boolean>;
  columns?: AnalyzeColumnInput[];
  notes?: string[];
  images?: InlineImageInput[];
}

interface GroundingSource {
  title: string;
  url: string;
}

function extractGroundingSources(response: unknown): GroundingSource[] {
  const respObj = response as {
    candidates?: Array<{
      groundingMetadata?: {
        groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
      };
    }>;
  };
  const rawChunks = respObj?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  const seenUrls = new Set<string>();
  const sources: GroundingSource[] = [];

  for (const chunk of rawChunks) {
    const web = chunk.web;
    if (web?.uri && !seenUrls.has(web.uri)) {
      seenUrls.add(web.uri);
      sources.push({
        title: web.title || web.uri,
        url: web.uri,
      });
    }
  }
  return sources.slice(0, 6);
}

function parseJsonFromModelText(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;
  try {
    return JSON.parse(candidate) as Record<string, unknown>;
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function buildImageParts(images?: InlineImageInput[]) {
  if (!Array.isArray(images)) return [];
  return images
    .filter(
      (img) =>
        img &&
        typeof img.data === 'string' &&
        img.data.length > 0 &&
        typeof img.mimeType === 'string' &&
        img.mimeType.startsWith('image/')
    )
    .slice(0, 4)
    .map((img) => ({
      inlineData: {
        mimeType: img.mimeType,
        data: img.data,
      },
    }));
}

const aiClient = () =>
  new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

const app = express();
app.use(express.json({ limit: '12mb' }));

app.post('/api/machine-caption', async (req, res) => {
  const body = (req.body || {}) as CaptionRequestBody;
  const lang = body.lang === 'en' ? 'en' : 'fa';

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    res.status(503).json({
      error:
        lang === 'fa'
          ? 'کلید API روی سرور تنظیم نشده است. لطفاً در بخش Settings > Secrets کلید Gemini را بررسی و فعال کنید.'
          : 'API key is not configured on the server. Please check your Gemini API key in Settings > Secrets.',
    });
    return;
  }

  const values = body.values || {};
  const brand = String(values.brand || '').trim();
  const model = String(values.model || '').trim();
  const machineType = String(values.machineType || '').trim();
  const machineTitle = body.machineTitle || `${brand} ${model}`.trim() || 'Industrial Machine';
  const imageParts = buildImageParts(body.images);

  if (
    !brand &&
    !model &&
    imageParts.length === 0 &&
    (!body.selectedSpecs || body.selectedSpecs.length === 0)
  ) {
    res.status(400).json({
      error:
        lang === 'fa'
          ? 'اطلاعات یا تصویری برای شناسایی دستگاه وجود ندارد.'
          : 'Not enough machine details or photos provided to generate a caption.',
    });
    return;
  }

  const dbLines = (body.selectedSpecs || []).map((s) => `- ${s.label}: ${s.value}`);
  const allDbEntries = Object.entries(values)
    .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
    .filter(([k]) => !body.hidePrice || (k !== 'salePrice' && k !== 'purchasePrice'))
    .filter(([k]) => k !== 'purchasePrice' && k !== 'driveFolderId')
    .map(([k, v]) => `- ${k}: ${String(v)}`);

  const notesText =
    body.notes && body.notes.length > 0 ? body.notes.join('\n- ') : 'None';

  const companyName = body.company?.name?.trim() || '';
  const companyPhone = body.company?.phone?.trim() || '';
  const companyAddress = body.company?.address?.trim() || '';
  const companyWebsite = body.company?.website?.trim() || '';

  const companyBlock = [
    companyName ? `Company: ${companyName}` : '',
    companyPhone ? `Phone: ${companyPhone}` : '',
    companyAddress ? `Address: ${companyAddress}` : '',
    companyWebsite ? `Website: ${companyWebsite}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const templateGuidance = body.template?.trim()
    ? `\nUser's Defined Caption Template (follow its tone, structure, and footer style carefully):\n"""\n${body.template.trim()}\n"""\n`
    : '';

  const systemInstruction =
    lang === 'fa'
      ? `شما متخصص فنی و بازاریابی ماشین‌آلات صنعتی چوب و MDF (مانند دورکن، لبه‌چسبان، سی‌ان‌سی، پرس وکیوم، سمباده پهن) هستید.
وظیفه شما نگارش یک کپشن حرفه‌ای، دقیق و آماده انتشار برای اشتراک‌گذاری در پیام‌رسان‌ها و ارسال ایمیل معرفی دستگاه است.

قوانین مهم:
1. ابتدا با بررسی تصاویر پیوست‌شده (در صورت وجود) و جستجو در منابع معتبر سازنده و کاتالوگ‌های فنی اینترنتی، مشخصات کلیدی و ویژگی‌های فنی واقعی مدل مورد نظر را استخراج کنید (مثل قدرت موتور/اسپیندل، ظرفیت کارگیر، سیستم کنترل، ایستگاه‌ها/محورها، سرعت پیشروی، مزایای مهندسی).
2. داده‌های ذخیره‌شده در بانک اطلاعاتی کاربر (سال ساخت، قیمت فروش، وضعیت، محل استقرار، یادداشت اورهال و مشخصات انتخاب‌شده) اولویت قطعی دارند؛ هرگز اعداد متناقض یا قیمت/سریال ساختگی تولید نکنید.
3. اگر قیمت مخفی شده است، هیچ قیمتی ذکر نکنید.
4. اگر قالب تعریف‌شده کاربر ارائه شده است، ساختار و لحن آن را رعایت کنید و حتماً در پایان کپشن نام شرکت، شماره تماس دقیق شرکت (${companyPhone || 'در صورت ثبت'}) و آدرس شرکت را درج کنید.
5. خروجی را فقط به شکل یک شیء JSON با دو کلید بنویسید:
{"emailSubject": "عنوان کوتاه و حرفه‌ای ایمیل", "caption": "متن کامل کپشن فارسی آماده ارسال"}`
      : `You are a senior technical specialist and marketing writer for industrial woodworking and MDF machinery.
Your task is to write a crisp, authoritative, ready-to-share caption and email subject for the specified machine.

Strict rules:
1. Inspect any attached machine photos and search authoritative manufacturer datasheets for the exact brand & model to extract key technical capabilities and engineering highlights.
2. Always treat the user's stored database fields as ground truth—never invent prices or serial numbers or contradict stored values.
3. If price is hidden, omit all price figures.
4. Follow the user's defined caption template structure if provided, and ALWAYS include the company name and exact company phone number (${companyPhone || 'if provided'}) in the closing contact block.
5. Return ONLY a JSON object with two keys:
{"emailSubject": "Concise professional email subject", "caption": "Complete formatted caption ready to send"}`;

  const userPrompt = `Machine Title: ${machineTitle}
Machine ID: ${body.machineId || '—'}
Brand: ${brand || '—'}
Model: ${model || '—'}
Type: ${machineType || '—'}
Status: ${body.statusLabel || '—'}
Hide Price: ${body.hidePrice ? 'YES (omit all price figures)' : 'NO'}
${templateGuidance}
Selected Specifications to Highlight (from DB):
${dbLines.length > 0 ? dbLines.join('\n') : 'Use relevant stored fields below'}

All Stored Database Fields:
${allDbEntries.join('\n')}

Technical / Overhaul Notes from DB:
- ${notesText}

Company Contact Info (MUST appear cleanly in caption):
${companyBlock || 'None'}`;

  try {
    const ai = aiClient();
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: {
        parts: [...imageParts, { text: userPrompt }],
      },
      config: {
        systemInstruction,
        tools: [{ googleSearch: {} }],
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const rawText = (response.text || '').trim();
    const parsed = parseJsonFromModelText(rawText);
    let caption =
      typeof parsed?.caption === 'string' ? parsed.caption.trim() : rawText;
    let emailSubject =
      typeof parsed?.emailSubject === 'string' && parsed.emailSubject.trim()
        ? parsed.emailSubject.trim()
        : machineTitle;

    if (!caption) {
      res.status(502).json({
        error:
          lang === 'fa'
            ? 'مدل پاسخی برای کپشن برنگرداند. لطفاً دوباره تلاش کنید.'
            : 'No caption text was returned by the model.',
      });
      return;
    }

    // Guarantee company phone number is always included if configured
    if (companyPhone && !caption.includes(companyPhone)) {
      const contactLine =
        lang === 'fa'
          ? `\n\n📞 تماس: ${companyPhone}${companyName ? ` | ${companyName}` : ''}`
          : `\n\n📞 Contact: ${companyPhone}${companyName ? ` | ${companyName}` : ''}`;
      caption = `${caption}${contactLine}`;
    }

    res.json({
      caption,
      emailSubject,
      sources: extractGroundingSources(response),
    });
  } catch (err) {
    const errObj = err as { status?: number; message?: string };
    const statusCode =
      typeof errObj?.status === 'number' && errObj.status >= 400 && errObj.status < 600
        ? errObj.status
        : 500;
    const message = errObj?.message || 'Failed to generate machine caption';
    res.status(statusCode).json({ error: message });
  }
});

app.post('/api/machine-analyze', async (req, res) => {
  const body = (req.body || {}) as AnalyzeRequestBody;
  const lang = body.lang === 'en' ? 'en' : 'fa';
  const mode = body.mode === 'inspection_note' ? 'inspection_note' : 'fill_specs';

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    res.status(503).json({
      error:
        lang === 'fa'
          ? 'کلید API روی سرور تنظیم نشده است. لطفاً در بخش Settings > Secrets کلید Gemini را بررسی و فعال کنید.'
          : 'API key is not configured on the server. Please check your Gemini API key in Settings > Secrets.',
    });
    return;
  }

  const currentValues = body.currentValues || {};
  const columns = Array.isArray(body.columns) ? body.columns : [];
  const imageParts = buildImageParts(body.images);

  const filledEntries = Object.entries(currentValues).filter(
    ([k, v]) =>
      k !== 'id' &&
      k !== 'createdDate' &&
      k !== 'driveFolderId' &&
      k !== 'status' &&
      v !== undefined &&
      v !== null &&
      String(v).trim() !== ''
  );

  if (imageParts.length === 0 && filledEntries.length === 0) {
    res.status(400).json({
      error:
        lang === 'fa'
          ? 'لطفاً حداقل یک عکس از دستگاه انتخاب کنید یا برند و مدل دستگاه را وارد نمایید تا هوش مصنوعی مشخصات را بررسی کند.'
          : 'Please attach at least one machine photo or enter the brand/model so AI can analyze and fill empty fields.',
    });
    return;
  }

  const ai = aiClient();

  if (mode === 'inspection_note') {
    const prompt =
      lang === 'fa'
        ? `بر اساس عکس‌های دستگاه و مشخصات ثبت‌شده زیر، یک یادداشت/گزارش فنی دقیق و کاربردی درباره وضعیت ظاهری، بخش‌های کلیدی فنی دستگاه و نکات مهم سرویس یا اورهال (در ۲ تا ۴ خط منظم فارسی) بنویس. هیچ اطلاعات ساختگی یا قیمت اضافه نکن.

مشخصات فعلی:
${filledEntries.map(([k, v]) => `- ${k}: ${String(v)}`).join('\n') || 'فقط تصویر موجود است'}
یادداشت‌های قبلی:
${(body.notes || []).join('\n') || 'ندارد'}`
        : `Based on the attached machine photos and recorded specifications below, write a concise 2-4 line technical inspection / overhaul assessment note in English. Do not fabricate prices or serial numbers.

Current specs:
${filledEntries.map(([k, v]) => `- ${k}: ${String(v)}`).join('\n') || 'Photo only'}
Previous notes:
${(body.notes || []).join('\n') || 'None'}`;

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts: [...imageParts, { text: prompt }] },
        config: {
          tools: [{ googleSearch: {} }],
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });
      const note = (response.text || '').trim();
      if (!note) {
        res.status(502).json({
          error: lang === 'fa' ? 'مدل گزارشی برنگرداند.' : 'No inspection note returned.',
        });
        return;
      }
      res.json({ note, sources: extractGroundingSources(response) });
    } catch (err) {
      const errObj = err as { status?: number; message?: string };
      const statusCode =
        typeof errObj?.status === 'number' && errObj.status >= 400 && errObj.status < 600
          ? errObj.status
          : 500;
      res.status(statusCode).json({ error: errObj?.message || 'Failed to generate note' });
    }
    return;
  }

  // mode === 'fill_specs'
  const candidateColumns = columns.filter((col) => {
    if (
      col.key === 'id' ||
      col.key === 'createdDate' ||
      col.key === 'driveFolderId' ||
      col.key === 'status' ||
      col.key === 'purchasePrice' ||
      col.key === 'salePrice'
    ) {
      return false;
    }
    const existing = currentValues[col.key];
    return existing === undefined || existing === null || String(existing).trim() === '';
  });

  if (candidateColumns.length === 0) {
    res.json({
      suggestedValues: {},
      fieldNotes: {},
      summary:
        lang === 'fa'
          ? 'تمام فیلدهای مشخصات فنی این دستگاه از قبل تکمیل شده‌اند.'
          : 'All technical specification fields for this machine are already filled.',
      sources: [],
    });
    return;
  }

  const schemaDescription = candidateColumns
    .map((c) => {
      const opts = c.options && c.options.length > 0 ? ` | allowed options: [${c.options.join(', ')}]` : '';
      return `- key: "${c.key}" | labelFa: "${c.labelFa}" | labelEn: "${c.labelEn}" | type: "${c.type}"${opts}`;
    })
    .join('\n');

  const systemInstruction =
    lang === 'fa'
      ? `شما مهندس ارشد ماشین‌آلات صنعتی چوب و MDF (دورکن، لبه‌چسبان، سی‌ان‌سی، پرس وکیوم، سمباده پهن، سوراخ‌کاری) هستید.
وظیفه شما تحلیل دقیق تصاویر دستگاه (شامل لوگو، پلاک، مدل بدنه، ایستگاه‌ها و ظاهر فنی) و جستجو در منابع معتبر اینترنتی و کاتالوگ‌های کارخانه سازنده برای تکمیل قطعی و صحیح فیلدهای خالی پروفایل دستگاه است.

قوانین اکید و غیرقابل‌تغییر:
1. فقط برای فیلدهای خالیِ فهرست‌شدۀ زیر مقدار پیشنهاد دهید و هرگز فیلدهای پرشده را تغییر ندهید.
2. فقط زمانی مقدار قرار دهید که از روی پلاک/تصویر یا کاتالوگ رسمی سازنده در وب کاملاً مطمئن هستید. اگر درباره یک فیلد (مثل شماره سریال، سال ساخت یا محل استقرار) اطمینان قطعی ندارید، آن کلید را اصلاً در suggestedValues نیاورید!
3. نوع داده را دقیق رعایت کنید:
   - فیلد type="number" باید فقط عدد خالص باشد (مثلاً 7.5 یا 1450 بدون واحد متنی).
   - فیلد type="dropdown" اگر allowed options دارد، باید دقیقاً یکی از گزینه‌های همان فهرست باشد.
   - فیلد type="checkbox" فقط true یا false باشد.
   - برای conditionNotes می‌توانید خلاصه فنی کوتاه وضعیت ظاهری دیده‌شده در عکس + قابلیت کلیدی مدل را به فارسی دقیق بنویسید (در صورت خالی بودن).
   - نام کشور سازنده (country) و توضیحات را به فارسی بنویسید.
4. خروجی را فقط به صورت یک شیء JSON معتبر بدون متن اضافه برگردانید:
{
  "summary": "توضیح ۱ تا ۲ خطی به فارسی درباره مدل شناسایی‌شده و مبنای تکمیل مشخصات",
  "suggestedValues": { "fieldKey": value },
  "fieldReasons": { "fieldKey": "منبع یا نشانه دیداری کوتاه به فارسی" }
}`
      : `You are a senior industrial woodworking and MDF machinery engineer.
Analyze the attached machine photos (brand logo, nameplate, model badge, configuration) and search authoritative manufacturer catalogs and technical datasheets via Google Search to accurately populate ONLY the empty profile fields.

Strict rules:
1. Only populate keys from the EMPTY candidate fields list below. Never overwrite already-filled fields.
2. Only include a field in suggestedValues when you have high, verified confidence from the photo/nameplate or official manufacturer specifications. Omit uncertain fields (never guess serialNumber, location, or unverified year).
3. Respect exact data types:
   - type="number": plain numeric value only (e.g. 7.5 or 1450, no unit string).
   - type="dropdown" with allowed options: MUST match one of the exact strings in allowed options.
   - type="checkbox": boolean true/false.
   - type="text": concise English technical value.
4. Return ONLY valid JSON with no extra prose:
{
  "summary": "1-2 sentence explanation of the identified machine and verified sources",
  "suggestedValues": { "fieldKey": value },
  "fieldReasons": { "fieldKey": "short source or visual cue" }
}`;

  const userPrompt = `Already Filled Profile Fields (Ground Truth - DO NOT modify):
${filledEntries.length > 0 ? filledEntries.map(([k, v]) => `- ${k}: ${String(v)}`).join('\n') : 'None yet (rely on attached machine photos)'}

EMPTY Candidate Fields to Fill if Verified:
${schemaDescription}`;

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: {
        parts: [...imageParts, { text: userPrompt }],
      },
      config: {
        systemInstruction,
        tools: [{ googleSearch: {} }],
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
      },
    });

    const parsed = parseJsonFromModelText(response.text || '');
    if (!parsed) {
      res.status(502).json({
        error:
          lang === 'fa'
            ? 'پاسخ هوش مصنوعی ساختار مشخصات معتبری نداشت. لطفاً دوباره امتحان کنید.'
            : 'AI returned an invalid specification structure. Please try again.',
      });
      return;
    }

    const rawSuggested =
      parsed.suggestedValues && typeof parsed.suggestedValues === 'object'
        ? (parsed.suggestedValues as Record<string, unknown>)
        : {};
    const rawReasons =
      parsed.fieldReasons && typeof parsed.fieldReasons === 'object'
        ? (parsed.fieldReasons as Record<string, unknown>)
        : {};

    const candidateMap = new Map(candidateColumns.map((c) => [c.key, c]));
    const sanitizedValues: Record<string, string | number | boolean> = {};
    const sanitizedReasons: Record<string, string> = {};

    for (const [key, val] of Object.entries(rawSuggested)) {
      const col = candidateMap.get(key);
      if (!col || val === null || val === undefined || val === '') continue;

      if (col.type === 'number') {
        const num = typeof val === 'number' ? val : Number(String(val).replace(/[^\d.-]/g, ''));
        if (!Number.isFinite(num)) continue;
        sanitizedValues[key] = num;
      } else if (col.type === 'checkbox') {
        sanitizedValues[key] = Boolean(val);
      } else if (col.type === 'dropdown' && col.options && col.options.length > 0) {
        const strVal = String(val).trim();
        const exact = col.options.find((opt) => opt.toLowerCase() === strVal.toLowerCase());
        const fuzzy = exact || col.options.find((opt) => opt.toLowerCase().includes(strVal.toLowerCase()));
        if (!fuzzy) continue;
        sanitizedValues[key] = fuzzy;
      } else {
        const strVal = String(val).trim();
        if (!strVal) continue;
        sanitizedValues[key] = strVal;
      }

      if (typeof rawReasons[key] === 'string' && rawReasons[key]) {
        sanitizedReasons[key] = String(rawReasons[key]);
      }
    }

    res.json({
      suggestedValues: sanitizedValues,
      fieldReasons: sanitizedReasons,
      summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : '',
      sources: extractGroundingSources(response),
    });
  } catch (err) {
    const errObj = err as { status?: number; message?: string };
    const statusCode =
      typeof errObj?.status === 'number' && errObj.status >= 400 && errObj.status < 600
        ? errObj.status
        : 500;
    res.status(statusCode).json({ error: errObj?.message || 'Failed to analyze machine' });
  }
});

async function startServer() {
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';
  const httpServer = http.createServer(app);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
