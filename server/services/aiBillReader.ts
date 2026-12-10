export interface InvoiceData {
  invoiceNumber?: string;
  invoiceDate?: string;
  dueDate?: string;
  supplierName?: string;
  supplierAbn?: string;
  supplierAddress?: string;
  supplierEmail?: string;
  supplierPhone?: string;
  siteAddress?: string;
  /** The builder's PO / order number the supplier quoted ("Your ref", "Order No", "PO"). Feeds PO matching. */
  purchaseOrderNumber?: string;
  totalAmount?: number;
  totalTax?: number;
  subtotalAmount?: number;
  lineItems?: Array<{
    description?: string;
    quantity?: number;
    unitPrice?: number;
    totalAmount?: number;
    taxAmount?: number;
  }>;
  currency?: string;
  confidence?: number;
  /** Raw extracted PDF text — used downstream for PO# detection. */
  rawText?: string;
}

import { exec } from "child_process";
import { promisify } from "util";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";

const execAsync = promisify(exec);

// ─── Anthropic client + parsing helpers ─────────────────────────────────────

// A slow/overloaded vision call must not hang past the platform's request
// ceiling. Cap it and let the SDK retry transient failures.
const ANTHROPIC_TIMEOUT_MS = 90_000;
const ANTHROPIC_MAX_RETRIES = 2;

// Media types Anthropic vision accepts. Anything else (e.g. tiff) 400s, so we
// reject it up-front with a clear message instead of an opaque API error.
const VISION_SUPPORTED_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
]);

async function getAnthropic() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "AI bill reading is not configured on the server (ANTHROPIC_API_KEY is missing).",
    );
  }
  const Anthropic = (await import("@anthropic-ai/sdk")).default;
  return new Anthropic({
    apiKey,
    timeout: ANTHROPIC_TIMEOUT_MS,
    maxRetries: ANTHROPIC_MAX_RETRIES,
  });
}

// Extract and parse the JSON object from a model response. Both failure modes
// (no JSON, or a truncated/malformed object from hitting max_tokens) get a
// clear, actionable message rather than a raw SyntaxError.
function parseAiJson(content: string, context: string): any {
  const jsonMatch = content.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    console.error(`[AI Bill Reader] No JSON in ${context} response:`, content.substring(0, 300));
    throw new Error(
      `The AI response (${context}) didn't contain readable invoice data — it may have been cut off. Try again.`,
    );
  }
  try {
    return JSON.parse(jsonMatch[0]);
  } catch {
    console.error(`[AI Bill Reader] Malformed JSON in ${context} response:`, content.substring(0, 300));
    throw new Error(
      `The AI returned malformed data (${context}), likely truncated on a large invoice. Try again.`,
    );
  }
}

// ─── Stage 1: PDF text extraction ───────────────────────────────────────────

// The first content block is not necessarily the text block. Models with
// adaptive thinking emit a thinking block first, and with the default
// display: "omitted" its text is empty — so reading content[0].text returned ""
// and the JSON parse failed with "no JSON found". Take the first actual text
// block instead.
function firstTextBlock(response: { content: Array<any> }): string {
  for (const block of response.content ?? []) {
    if (block?.type === "text" && typeof block.text === "string" && block.text.trim()) {
      return block.text;
    }
  }
  return "";
}

async function extractTextFromPdf(pdfBuffer: Buffer): Promise<string> {
  try {
    const pdfParse = (await import("pdf-parse")).default;
    const data = await pdfParse(pdfBuffer, { max: 3 });
    return data.text ?? "";
  } catch {
    return "";
  }
}

// ─── Stage 2: Regex extraction for structured fields ────────────────────────

interface RegexExtractedFields {
  abn?: string;
  invoiceNumber?: string;
  invoiceDate?: string;
  dueDate?: string;
  totalAmountIncGst?: number;
  gstAmount?: number;
  subtotal?: number;
}

function parseDateString(dateStr: string): string {
  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = dateStr.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (dmyMatch) {
    const [, d, m, y] = dmyMatch;
    const year = y.length === 2 ? `20${y}` : y;
    return `${year}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }
  // D MMM YYYY (e.g. 5 Mar 2025)
  const monthNames: Record<string, string> = {
    jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
    jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
  };
  const dmonthMatch = dateStr.match(/^(\d{1,2})\s+(\w{3,9})\s+(\d{4})$/i);
  if (dmonthMatch) {
    const [, d, mon, y] = dmonthMatch;
    const m = monthNames[mon.slice(0, 3).toLowerCase()];
    if (m) return `${y}-${m}-${d.padStart(2, "0")}`;
  }
  // YYYY-MM-DD already
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  return dateStr;
}

function extractFieldsWithRegex(text: string): RegexExtractedFields {
  const result: RegexExtractedFields = {};

  // ABN: 11 digits with optional spaces
  const abnMatch = text.match(/ABN[:\s]+(\d{2}\s?\d{3}\s?\d{3}\s?\d{3})/i);
  if (abnMatch) result.abn = abnMatch[1].replace(/\s/g, "");

  // Invoice number
  const invMatch = text.match(
    /(?:invoice\s*(?:no|number|#)[:\s]*|inv[:\s#-]+)([A-Z0-9-]{2,20})/i,
  );
  if (invMatch) result.invoiceNumber = invMatch[1].trim();

  // Invoice date
  const datePatterns = [
    /(?:invoice\s+date|date\s+of\s+invoice|tax\s+invoice\s+date|date)[:\s]+(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i,
    /(?:invoice\s+date|date)[:\s]+(\d{1,2}\s+\w+\s+\d{4})/i,
  ];
  for (const pattern of datePatterns) {
    const match = text.match(pattern);
    if (match) { result.invoiceDate = parseDateString(match[1]); break; }
  }

  // Due date
  const dueDateMatch = text.match(
    /(?:due\s+date|payment\s+due|due\s+by)[:\s]+(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i,
  );
  if (dueDateMatch) result.dueDate = parseDateString(dueDateMatch[1]);

  // GST amount
  const gstMatch = text.match(/(?:(?:total\s+)?gst|tax\s+amount)[:\s]+\$?\s*([\d,]+\.?\d{0,2})/i);
  if (gstMatch) result.gstAmount = parseFloat(gstMatch[1].replace(/,/g, ""));

  // Total inc GST — try specific labels first, then generic "Total"
  const totalPatterns = [
    /(?:total\s+amount|amount\s+due|balance\s+due|total\s+inc\.?\s*gst|total\s+payable)[:\s]+\$?\s*([\d,]+\.?\d{0,2})/i,
    /\btotal\b[:\s]+\$?\s*([\d,]+\.?\d{0,2})/i,
  ];
  for (const pattern of totalPatterns) {
    const match = text.match(pattern);
    if (match) { result.totalAmountIncGst = parseFloat(match[1].replace(/,/g, "")); break; }
  }

  // Subtotal (ex GST)
  const subtotalMatch = text.match(
    /(?:subtotal|sub\s*total|total\s+ex\.?\s*gst|amount\s+ex\.?\s*gst)[:\s]+\$?\s*([\d,]+\.?\d{0,2})/i,
  );
  if (subtotalMatch) result.subtotal = parseFloat(subtotalMatch[1].replace(/,/g, ""));

  return result;
}

// ─── Stage 3: Small AI model for semantic fields ─────────────────────────────

interface AIInvoiceResponse {
  invoiceNumber?: string;
  invoiceDate?: string;
  dueDate?: string;
  supplierName?: string;
  supplierAbn?: string;
  supplierAddress?: string;
  supplierEmail?: string;
  supplierPhone?: string;
  siteAddress?: string;
  /** The builder's PO / order number the supplier quoted ("Your ref", "Order No", "PO"). Feeds PO matching. */
  purchaseOrderNumber?: string;
  totalAmount?: number;
  totalTax?: number;
  subtotalAmount?: number;
  lineItems?: Array<{
    description?: string;
    quantity?: number;
    unitPrice?: number;
    totalAmount?: number;
    taxAmount?: number;
  }>;
  currency?: string;
}

async function extractSemanticFields(
  rawText: string,
  alreadyExtracted: RegexExtractedFields,
): Promise<AIInvoiceResponse> {
  const anthropic = await getAnthropic();

  const knownLines: string[] = [];
  if (alreadyExtracted.abn) knownLines.push(`ABN already found: ${alreadyExtracted.abn} — do not re-extract.`);
  if (alreadyExtracted.invoiceNumber) knownLines.push(`Invoice number already found: ${alreadyExtracted.invoiceNumber} — do not re-extract.`);
  if (alreadyExtracted.invoiceDate) knownLines.push(`Invoice date already found: ${alreadyExtracted.invoiceDate} — do not re-extract.`);
  if (alreadyExtracted.dueDate) knownLines.push(`Due date already found: ${alreadyExtracted.dueDate} — do not re-extract.`);
  if (alreadyExtracted.totalAmountIncGst) knownLines.push(`Total (inc GST) already found: ${alreadyExtracted.totalAmountIncGst} — do not re-extract.`);
  if (alreadyExtracted.gstAmount) knownLines.push(`GST amount already found: ${alreadyExtracted.gstAmount} — do not re-extract.`);
  if (alreadyExtracted.subtotal) knownLines.push(`Subtotal already found: ${alreadyExtracted.subtotal} — do not re-extract.`);

  const prompt = `Extract the following fields from this invoice text. Return JSON only, no explanation or markdown.

${knownLines.length > 0 ? `Already extracted (do NOT re-extract these):\n${knownLines.join("\n")}\n` : ""}
Fields to extract:
- supplierName: the trading/company name of the business SENDING this invoice — from their letterhead or "From:" block, NOT the recipient
${!alreadyExtracted.abn ? "- supplierAbn: ABN of the supplier, digits only (e.g. \"12345678901\"), null if not found" : ""}
- supplierAddress: supplier's business/office address, null if not found
- supplierEmail: supplier's contact email, null if not found
- supplierPhone: supplier's contact phone, null if not found
- siteAddress: job site / delivery address where work was performed — often labelled "Site:", "Job Address:", or "Delivery Address:". null if not found
- purchaseOrderNumber: the CUSTOMER's purchase order / order number quoted on the invoice — often labelled "PO", "PO No", "Order No", "Customer Order", "Your Ref", "Cust Ref" or "Reference" — exactly as printed. NOT the supplier's own invoice or sales order number. null if not found
${!alreadyExtracted.invoiceNumber ? '- invoiceNumber: invoice/bill reference number, null if not found' : ""}
${!alreadyExtracted.invoiceDate ? '- invoiceDate: invoice date in YYYY-MM-DD format, null if not found' : ""}
${!alreadyExtracted.dueDate ? '- dueDate: payment due date in YYYY-MM-DD format, null if not found' : ""}
${!alreadyExtracted.totalAmountIncGst ? '- totalAmount: total amount due including GST, as a number in dollars, null if not found' : ""}
${!alreadyExtracted.gstAmount ? '- totalTax: GST/tax amount, as a number in dollars, null if not found' : ""}
${!alreadyExtracted.subtotal ? '- subtotalAmount: subtotal before GST, as a number in dollars, null if not found' : ""}
- currency: 3-letter currency code, default "AUD"
- lineItems: array of { description, quantity, unitPrice, totalAmount, taxAmount } — all monetary values in dollars

Invoice text:
---
${rawText.substring(0, 60000)}
---

Return ONLY valid JSON. No markdown fences.`;

  const response = await anthropic.messages.create({
    // The text was being cut at 4000 characters — about a page and a half — so
    // on any longer invoice the tail simply never reached the model and those
    // lines came back missing. Haiku has a 200K context; the cut was arbitrary.
    // max_tokens was the matching ceiling on the way out: a long line-item
    // array hit 2048 and the JSON came back truncated, which parseAiJson
    // reports as "malformed data".
    model: "claude-haiku-4-5",
    max_tokens: 8192,
    messages: [{ role: "user", content: prompt }],
  });

  const content = firstTextBlock(response as any);
  return parseAiJson(content, "text extraction");
}

// ─── Vision fallback (existing behaviour for scanned/image PDFs) ─────────────

const VISION_EXTRACTION_PROMPT = `You are an expert invoice/bill data extraction system. Analyze the provided document image and extract all relevant invoice data.

Return a JSON object with the following structure. All monetary values should be in their original dollar amounts (NOT cents):

{
  "invoiceNumber": "string or null",
  "invoiceDate": "YYYY-MM-DD format or null",
  "dueDate": "YYYY-MM-DD format or null",
  "supplierName": "the trading name or company name of the business sending this invoice, as printed on the invoice letterhead or 'From:' / sender block — NOT the recipient",
  "supplierAbn": "ABN (Australian Business Number) of the supplier if present on the invoice — digits only, no spaces (e.g. '12345678901'). null if not found",
  "supplierAddress": "full supplier address of the supplier/vendor (their business address) or null",
  "supplierEmail": "supplier email or null",
  "supplierPhone": "supplier phone number or null",
  "siteAddress": "the delivery/job site/installation address where work was performed or materials delivered — often labelled 'Site:', 'Job Address:', 'Delivery Address:', or appears in invoice description. null if not found",
  "purchaseOrderNumber": "the CUSTOMER's purchase order / order number quoted on the invoice — often labelled 'PO', 'PO No', 'Order No', 'Customer Order', 'Your Ref', 'Cust Ref' or 'Reference' — exactly as printed (handwritten counts). NOT the supplier's own invoice or sales order number. null if not found",
  "totalAmount": number or null (total amount including tax, in dollars),
  "totalTax": number or null (total GST/tax amount, in dollars),
  "subtotalAmount": number or null (subtotal before tax, in dollars),
  "lineItems": [
    {
      "description": "item description",
      "quantity": number or null,
      "unitPrice": number or null (in dollars),
      "totalAmount": number or null (line total in dollars),
      "taxAmount": number or null (line tax in dollars)
    }
  ],
  "currency": "3-letter currency code like AUD, USD, etc. Default to AUD if not specified"
}

Rules:
- Extract ALL line items visible on the invoice/bill document
- If a field is not found, set it to null
- Dates must be in YYYY-MM-DD format. If dates use Australian DD/MM/YYYY format, convert them correctly (e.g., 15/03/2025 becomes 2025-03-15)
- Monetary values are numbers (not strings), in dollars (e.g., 150.00 not 15000)
- For quantity, default to 1 if not explicitly stated
- Look for GST, VAT, or tax amounts. Australian invoices typically have 10% GST
- If you see a tax invoice, statement, or bill - extract ALL data from it even if quality is low
- If the document contains a table of items/charges, extract each row as a line item
- For multi-page documents, combine data from all pages
- Return ONLY valid JSON, no markdown or explanation
- IMPORTANT: Always try your best to extract data. Even if the image quality is poor, extract whatever you can see`;

function getMimeType(fileName: string): string {
  const ext = fileName.toLowerCase().split(".").pop();
  switch (ext) {
    case "pdf": return "application/pdf";
    case "png": return "image/png";
    case "jpg":
    case "jpeg": return "image/jpeg";
    case "gif": return "image/gif";
    case "webp": return "image/webp";
    case "tiff":
    case "tif": return "image/tiff";
    default: return "image/jpeg";
  }
}

async function convertPdfToImages(pdfBuffer: Buffer): Promise<string[]> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bill-pdf-"));
  const pdfPath = path.join(tmpDir, "input.pdf");
  fs.writeFileSync(pdfPath, pdfBuffer);

  const outputPrefix = path.join(tmpDir, "page");
  // 150dpi renders A4 at ~1240x1754 — well under what the model can use, and
  // that lost detail is lost for good. 220dpi puts the long edge at ~2576px,
  // which is exactly the high-resolution tier's limit: maximum fidelity with
  // no server-side downscale and no bytes spent on resolution that would only
  // be thrown away again.
  await execAsync(`pdftoppm -png -r 220 -l 3 "${pdfPath}" "${outputPrefix}"`);

  const files = fs
    .readdirSync(tmpDir)
    .filter((f) => f.startsWith("page") && f.endsWith(".png"))
    .sort()
    .slice(0, 3);

  const base64Images = files.map((f) => {
    const imgBuffer = fs.readFileSync(path.join(tmpDir, f));
    return `data:image/png;base64,${imgBuffer.toString("base64")}`;
  });

  fs.rmSync(tmpDir, { recursive: true, force: true });
  return base64Images;
}

async function extractWithVision(pdfBuffer: Buffer): Promise<AIInvoiceResponse> {
  const anthropic = await getAnthropic();

  const pageImages = await convertPdfToImages(pdfBuffer);
  if (pageImages.length === 0) {
    throw new Error("Failed to convert scanned PDF to images for vision processing");
  }

  const imageBlocks = pageImages.map((dataUrl) => {
    const base64 = dataUrl.replace(/^data:image\/\w+;base64,/, "");
    return {
      type: "image" as const,
      source: {
        type: "base64" as const,
        media_type: "image/png" as const,
        data: base64,
      },
    };
  });

  const response = await anthropic.messages.create({
    // Standard-tier models cap images at 1568px on the long edge and 1568
    // visual tokens; anything larger is downscaled before the model sees it. A
    // phone photo of a receipt lost most of its small print to that downscale,
    // which is why whole lines went missing. Claude Opus 5 is in the
    // high-resolution tier — 2576px long edge, up to 4784 visual tokens — so
    // the same photo arrives with roughly three times the detail.
    model: "claude-opus-5",
    max_tokens: 8192,
    messages: [
      {
        role: "user",
        content: [{ type: "text", text: VISION_EXTRACTION_PROMPT }, ...imageBlocks],
      },
    ],
  });

  const content = firstTextBlock(response as any);
  return parseAiJson(content, "scanned-PDF vision");
}

// ─── Non-PDF image extraction (single image, no text to extract) ─────────────

async function extractFromImage(
  base64Clean: string,
  mimeType: string,
): Promise<AIInvoiceResponse> {
  if (!VISION_SUPPORTED_MIME.has(mimeType)) {
    throw new Error(
      `Unsupported image type "${mimeType}". Convert the invoice to PDF, PNG, or JPG and try again.`,
    );
  }
  // The API rejects images over 10MB base64. Without this the rejection came
  // back as a generic extraction failure with nothing pointing at the photo.
  const MAX_IMAGE_BASE64_BYTES = 10 * 1024 * 1024;
  if (base64Clean.length > MAX_IMAGE_BASE64_BYTES) {
    throw new Error(
      "This image is too large to read (over 10MB). Retake it at a lower resolution, or save it as a PDF.",
    );
  }
  const anthropic = await getAnthropic();

  const response = await anthropic.messages.create({
    // Standard-tier models cap images at 1568px on the long edge and 1568
    // visual tokens; anything larger is downscaled before the model sees it. A
    // phone photo of a receipt lost most of its small print to that downscale,
    // which is why whole lines went missing. Claude Opus 5 is in the
    // high-resolution tier — 2576px long edge, up to 4784 visual tokens — so
    // the same photo arrives with roughly three times the detail.
    model: "claude-opus-5",
    max_tokens: 8192,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: VISION_EXTRACTION_PROMPT },
          {
            type: "image",
            source: {
              type: "base64",
              media_type: mimeType as any,
              data: base64Clean,
            },
          },
        ],
      },
    ],
  });

  const content = firstTextBlock(response as any);
  return parseAiJson(content, "image vision");
}

// ─── Main entry point ─────────────────────────────────────────────────────────

export async function processInvoiceWithAI(
  base64Data: string,
  fileName: string,
): Promise<InvoiceData> {
  const base64Clean = base64Data.replace(/^data:.*?;base64,/, "");
  const mimeType = getMimeType(fileName);
  const isPdf = mimeType === "application/pdf";

  const toCents = (val: number | undefined | null): number | undefined => {
    if (val === undefined || val === null) return undefined;
    return Math.round(val * 100);
  };

  let aiResponse: AIInvoiceResponse;
  let extractedRawText = "";

  if (!isPdf) {
    // Non-PDF image — go straight to vision
    console.log("[AI Bill Reader] Non-PDF file — using vision extraction");
    aiResponse = await extractFromImage(base64Clean, mimeType);
  } else {
    // PDF: try text extraction first
    const pdfBuffer = Buffer.from(base64Clean, "base64");
    const rawText = await extractTextFromPdf(pdfBuffer);
    extractedRawText = rawText;

    if (rawText.length < 50) {
      // Scanned / image PDF — fall back to vision
      console.log("[AI Bill Reader] PDF has insufficient text (scanned image?) — falling back to vision extraction");
      aiResponse = await extractWithVision(pdfBuffer);
    } else {
      // Text-based PDF — run hybrid pipeline
      console.log(`[AI Bill Reader] PDF text extracted (${rawText.length} chars) — running hybrid pipeline`);

      // Stage 2: regex
      const regexFields = extractFieldsWithRegex(rawText);
      console.log("[AI Bill Reader] Regex extracted:", JSON.stringify(regexFields));

      // Stage 3: small AI model for semantic fields
      const semanticFields = await extractSemanticFields(rawText, regexFields);
      console.log("[AI Bill Reader] Semantic AI extracted — supplier:", semanticFields.supplierName, "lines:", semanticFields.lineItems?.length ?? 0);

      // Merge: regex wins for fields it confidently found
      aiResponse = {
        supplierName: semanticFields.supplierName,
        supplierAbn: regexFields.abn ?? semanticFields.supplierAbn,
        supplierAddress: semanticFields.supplierAddress,
        supplierEmail: semanticFields.supplierEmail,
        supplierPhone: semanticFields.supplierPhone,
        siteAddress: semanticFields.siteAddress,
        purchaseOrderNumber: semanticFields.purchaseOrderNumber,
        invoiceNumber: regexFields.invoiceNumber ?? semanticFields.invoiceNumber,
        invoiceDate: regexFields.invoiceDate ?? semanticFields.invoiceDate,
        dueDate: regexFields.dueDate ?? semanticFields.dueDate,
        totalAmount: regexFields.totalAmountIncGst ?? semanticFields.totalAmount,
        totalTax: regexFields.gstAmount ?? semanticFields.totalTax,
        subtotalAmount: regexFields.subtotal ?? semanticFields.subtotalAmount,
        lineItems: semanticFields.lineItems,
        currency: semanticFields.currency ?? "AUD",
      };
    }
  }

  const result: InvoiceData = {
    invoiceNumber: aiResponse.invoiceNumber || undefined,
    invoiceDate: aiResponse.invoiceDate || undefined,
    dueDate: aiResponse.dueDate || undefined,
    supplierName: aiResponse.supplierName || undefined,
    supplierAbn: aiResponse.supplierAbn || undefined,
    supplierAddress: aiResponse.supplierAddress || undefined,
    supplierEmail: aiResponse.supplierEmail || undefined,
    supplierPhone: aiResponse.supplierPhone || undefined,
    siteAddress: aiResponse.siteAddress || undefined,
    purchaseOrderNumber: typeof aiResponse.purchaseOrderNumber === "string" && aiResponse.purchaseOrderNumber.trim()
      ? aiResponse.purchaseOrderNumber.trim()
      : undefined,
    totalAmount: toCents(aiResponse.totalAmount),
    totalTax: toCents(aiResponse.totalTax),
    subtotalAmount: toCents(aiResponse.subtotalAmount),
    lineItems: aiResponse.lineItems?.map((item) => ({
      description: item.description || undefined,
      quantity: item.quantity ?? 1,
      unitPrice: toCents(item.unitPrice),
      totalAmount: toCents(item.totalAmount),
      taxAmount: toCents(item.taxAmount),
    })),
    currency: aiResponse.currency || "AUD",
    rawText: extractedRawText || undefined,
  };

  // Confidence reflects how many of the fields that matter for a usable bill
  // actually came back — not a fixed number. Downstream can use this to flag
  // low-quality reads for closer review.
  result.confidence = computeConfidence(result);

  return result;
}

function computeConfidence(r: InvoiceData): number {
  const signals = [
    !!r.supplierName,
    !!r.invoiceNumber,
    !!r.invoiceDate,
    r.totalAmount != null && r.totalAmount > 0,
    (r.lineItems?.length ?? 0) > 0,
  ];
  const hits = signals.filter(Boolean).length;
  return Math.round((hits / signals.length) * 100) / 100;
}
