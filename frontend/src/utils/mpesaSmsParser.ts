export interface ParsedMpesaSms {
  code?: string;
  buyerName?: string;
  buyerPhone?: string;
  amountKsh?: number;
}

/**
 * Extracts M-Pesa / Pochi la Biashara fields from an incoming SMS notification.
 * Requires at least one letter and one digit in fallback code matching so a 10-digit
 * Kenyan phone number (07XXXXXXXX) is never mistaken for a transaction code.
 */
export function parseMpesaSmsText(raw: string): ParsedMpesaSms {
  const text = raw.trim();
  if (!text) return {};

  const leadCodeMatch = text.match(/^\s*([A-Z0-9]{10})\s+Confirmed/i);
  const alphaNumCodeMatch = text.match(
    /\b(?=[A-Z0-9]{10}\b)(?=.*[A-Z])(?=.*\d)[A-Z0-9]{10}\b/i
  );
  const code = (leadCodeMatch?.[1] || alphaNumCodeMatch?.[0])?.toUpperCase();

  const amountMatch = text.match(/(?:Ksh|KES)\.?\s*([\d,]+(?:\.\d{1,2})?)/i);
  const amountNum = amountMatch?.[1] ? parseFloat(amountMatch[1].replace(/,/g, '')) : NaN;
  const amountKsh = !isNaN(amountNum) && amountNum > 0 ? Math.round(amountNum) : undefined;

  const phoneMatch = text.match(/(?:\+?254|0)(?:7|1)\d{8}/);
  const buyerPhone = phoneMatch?.[0];

  const nameMatch = text.match(
    /(?:from|to)\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,3})(?=\s+(?:\+?254|0)\d|\s+on\b|\s+for\b|\.|,|$)/i
  );
  const buyerName = nameMatch?.[1]?.trim() || undefined;

  return { code, buyerName, buyerPhone, amountKsh };
}
