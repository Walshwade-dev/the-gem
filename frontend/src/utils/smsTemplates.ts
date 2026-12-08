export function buildPochiPaymentSms(params: {
  pochiNumber: string;
  amountKsh: number;
  itemDesc: string;
  buyerName?: string;
}): string {
  const num = (params.pochiNumber || '0115148000').trim();
  return (
    `THE GEM — OFFICIAL PAYMENT DETAILS\n` +
    `Pay via M-Pesa / Pochi la Biashara to:\n` +
    `${num}\n` +
    `Amount: KES ${Math.round(params.amountKsh).toLocaleString()}\n` +
    `Order: ${params.itemDesc}\n` +
    `Please reply or share your M-Pesa confirmation code after paying.`
  );
}

export function buildThankYouReceiptSms(params: {
  buyerName?: string;
  itemDesc: string;
  amountKsh: number;
  paymentMethod: string;
  mpesaCode?: string;
  cashAmountKsh?: number;
  mpesaAmountKsh?: number;
  storeName?: string;
}): string {
  const store = params.storeName?.trim() || 'The Gem';
  const greeting = params.buyerName?.trim() ? ` ${params.buyerName.trim()}` : '';
  const codePart = params.mpesaCode?.trim() ? ` (Ref: ${params.mpesaCode.trim()})` : '';
  const isSplit =
    params.paymentMethod === 'SPLIT' ||
    ((params.cashAmountKsh ?? 0) > 0 && (params.mpesaAmountKsh ?? 0) > 0);

  const paymentLine = isSplit
    ? `Paid: KES ${Math.round(params.amountKsh).toLocaleString()} (Cash: KES ${Math.round(
        params.cashAmountKsh ?? 0
      ).toLocaleString()} + M-Pesa: KES ${Math.round(
        params.mpesaAmountKsh ?? 0
      ).toLocaleString()}${codePart})`
    : `Paid: KES ${Math.round(params.amountKsh).toLocaleString()} via ${params.paymentMethod}${codePart}`;

  return (
    `${store.toUpperCase()} — OFFICIAL RECEIPT\n` +
    `Thank you${greeting} for your purchase!\n` +
    `Item: ${params.itemDesc}\n` +
    `${paymentLine}\n` +
    `We appreciate you purchasing from ${store} and truly value doing business with you. You are always welcome back next time!`
  );
}

export function buildCreditAgreementSms(params: {
  buyerName: string;
  nationalId: string;
  quantity: number;
  gradeLabel: string;
  totalAmount: number;
  truckPlate: string;
}): string {
  return (
    `THE GEM — CREDIT ACKNOWLEDGEMENT\n` +
    `Dear ${params.buyerName.trim()} (ID: ${params.nationalId.trim()}), ` +
    `you have taken ${params.quantity} nets of ${params.gradeLabel} on credit ` +
    `worth KES ${Math.round(params.totalAmount).toLocaleString()} (Truck ${params.truckPlate}).\n` +
    `Reply YES to confirm and sign off this credit record.`
  );
}

export function buildSellerOtpInviteSms(params: {
  sellerName: string;
  code: string;
  storeName?: string;
}): string {
  const store = params.storeName?.trim() || 'The Gem';
  return (
    `${store.toUpperCase()} — SELLER LOGIN OTP\n` +
    `Hello ${params.sellerName.trim()}, your one-time access code is:\n` +
    `${params.code}\n` +
    `Open the app -> Sales Login, enter this code to access your account and set up your passphrase. Valid for 24 hours.`
  );
}

export function buildCreditReminderSms(params: {
  customerName: string;
  balanceKsh: number;
  dueDate: string;
  pochiNumber?: string;
  storeName?: string;
}): string {
  const store = params.storeName?.trim() || 'The Gem';
  const pochi = (params.pochiNumber || '0115148000').trim();
  return (
    `${store.toUpperCase()} — CREDIT REPAYMENT REMINDER\n` +
    `Dear ${params.customerName.trim()}, your credit balance of KES ${Math.round(params.balanceKsh).toLocaleString()} is due (${params.dueDate}).\n` +
    `Pay via M-Pesa / Pochi la Biashara to:\n` +
    `${pochi}\n` +
    `We appreciate doing business with you at ${store} — thank you!`
  );
}

export interface DayClosureCreditLine {
  buyerName: string;
  grade?: string;
  nets: number;
  unitPrice?: number;
  amount: number;
  batchLabel?: string;
}

export interface DayClosureExpenseLine {
  label: string;
  amount: number;
  statusText?: string;
}

export interface DayClosureBatchLine {
  label: string;
  openingG1: number;
  openingG2: number;
  closingG1: number;
  closingG2: number;
  soldG1: number;
  soldG2: number;
  totalSales: number;
}

export function buildDayClosureReceiptSms(params: {
  sellerName: string;
  storeName: string;
  dateText: string;
  dayNumber?: number;
  isLive?: boolean;
  truckPlate?: string;
  g1Opening?: number;
  g2Opening?: number;
  g1Closing?: number;
  g2Closing?: number;
  g1Sold: number;
  g2Sold: number;
  g1Price?: number;
  g2Price?: number;
  g1Sales?: number;
  g2Sales?: number;
  grossSales: number;
  creditEntries?: DayClosureCreditLine[];
  creditTotal: number;
  salesAfterCredit?: number;
  expenseItems?: DayClosureExpenseLine[];
  expensesTotal: number;
  balanceAfterExpenses?: number;
  cashInHand: number;
  mpesaDirect: number;
  totalRemitted: number;
  isBalanced?: boolean;
  batchRows?: DayClosureBatchLine[];
}): string {
  const fmt = (n: number) => Math.round(n).toLocaleString();
  const store = (params.storeName || 'The Gem').trim();
  const dayLabel = params.dayNumber ? `Day ${params.dayNumber}` : 'Daily Closure';
  const truckPart = params.truckPlate?.trim() ? ` | Truck(s): ${params.truckPlate.trim()}` : '';
  const modeNote = params.isLive ? ' (Live)' : ' (Sealed)';

  const openG1 = params.g1Opening ?? params.g1Sold;
  const openG2 = params.g2Opening ?? params.g2Sold;
  const closeG1 = params.g1Closing ?? Math.max(0, openG1 - params.g1Sold);
  const closeG2 = params.g2Closing ?? Math.max(0, openG2 - params.g2Sold);
  const hasG2 = openG2 > 0 || closeG2 > 0 || params.g2Sold > 0 || (params.g2Sales ?? 0) > 0;

  const lines: string[] = [
    `${store.toUpperCase()} — DAILY CLOSURE RECEIPT${modeNote}`,
    `${dayLabel} | Date: ${params.dateText}${truckPart}`,
    `Prepared By: ${params.sellerName}`,
    `--------------------------------`,
    `1. OPENING STOCK`,
    `- Grade 1: ${openG1} nets`,
  ];
  if (hasG2) lines.push(`- Grade 2: ${openG2} nets`);

  lines.push(`2. CLOSING STOCK`);
  lines.push(`- Grade 1: ${closeG1} nets`);
  if (hasG2) lines.push(`- Grade 2: ${closeG2} nets`);

  lines.push(`3. DIFFERENCE (SOLD)`);
  lines.push(`- Grade 1: ${openG1} - ${closeG1} = ${params.g1Sold} nets`);
  if (hasG2) lines.push(`- Grade 2: ${openG2} - ${closeG2} = ${params.g2Sold} nets`);

  if (params.batchRows && params.batchRows.length > 1) {
    lines.push(`Per-Batch Summary:`);
    for (const b of params.batchRows) {
      const bSold = b.soldG1 + b.soldG2;
      lines.push(
        `• ${b.label}: Open ${b.openingG1 + b.openingG2} -> Close ${b.closingG1 + b.closingG2} | Sold ${bSold} nets = KES ${fmt(b.totalSales)}`
      );
    }
  }

  lines.push(`4. SALES BREAKDOWN`);
  if (params.g1Price && params.g1Price > 0 && params.g1Sales !== undefined && (!params.batchRows || params.batchRows.length <= 1)) {
    lines.push(`- Grade 1: ${params.g1Sold} nets x ${fmt(params.g1Price)} = KES ${fmt(params.g1Sales)}`);
  } else {
    lines.push(`- Grade 1 (${params.g1Sold} nets): KES ${fmt(params.g1Sales ?? 0)}`);
  }
  if (hasG2) {
    if (params.g2Price && params.g2Price > 0 && params.g2Sales !== undefined && (!params.batchRows || params.batchRows.length <= 1)) {
      lines.push(`- Grade 2: ${params.g2Sold} nets x ${fmt(params.g2Price)} = KES ${fmt(params.g2Sales)}`);
    } else {
      lines.push(`- Grade 2 (${params.g2Sold} nets): KES ${fmt(params.g2Sales ?? 0)}`);
    }
  }
  lines.push(`Gross Sales: KES ${fmt(params.grossSales)}`);

  lines.push(`5. CREDIT ISSUED`);
  if (params.creditEntries && params.creditEntries.length > 0) {
    for (const c of params.creditEntries) {
      const batchTag = c.batchLabel ? `[${c.batchLabel}] ` : '';
      const rateTag = c.unitPrice ? ` x ${fmt(c.unitPrice)}` : '';
      lines.push(`- ${batchTag}${c.buyerName}: ${c.nets} nets${rateTag} = KES ${fmt(c.amount)}`);
    }
  } else {
    lines.push(`- None (KES 0)`);
  }
  const netSalesAfterCredit = params.salesAfterCredit ?? params.grossSales - params.creditTotal;
  lines.push(`Total Credit: KES ${fmt(params.creditTotal)}`);
  lines.push(`Sales After Credit: KES ${fmt(netSalesAfterCredit)}`);

  lines.push(`6. EXPENSES & DEDUCTIONS`);
  if (params.expenseItems && params.expenseItems.length > 0) {
    for (const e of params.expenseItems) {
      const statusSuffix = e.statusText ? ` [${e.statusText}]` : '';
      lines.push(`- ${e.label}: KES ${fmt(e.amount)}${statusSuffix}`);
    }
  } else {
    lines.push(`- None (KES 0)`);
  }
  lines.push(`Total Approved Deductions: KES ${fmt(params.expensesTotal)}`);

  const balanceAfterExp =
    params.balanceAfterExpenses ?? netSalesAfterCredit - params.expensesTotal;
  lines.push(`--------------------------------`);
  lines.push(`BALANCE AFTER EXPENSES: KES ${fmt(balanceAfterExp)}`);
  lines.push(`7. REMITTANCE BREAKDOWN`);
  lines.push(`- Cash In Hand / Deposited: KES ${fmt(params.cashInHand)}`);
  lines.push(`- M-Pesa Deposited Directly: KES ${fmt(params.mpesaDirect)}`);
  lines.push(`TOTAL REMITTED: KES ${fmt(params.totalRemitted)}`);

  const variance = Math.round(params.totalRemitted - balanceAfterExp);
  const statusLine =
    params.isBalanced || variance === 0
      ? `Status: BALANCED`
      : `Status: Discrepancy of KES ${fmt(variance)}`;
  lines.push(statusLine);

  return lines.join('\n');
}
