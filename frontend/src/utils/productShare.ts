import type React from 'react';
import { Platform, Share, type View } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import * as Sharing from 'expo-sharing';

export interface AcceptedModesFlag {
  CASH: boolean;
  MPESA: boolean;
  CREDIT: boolean;
}

export function formatPaymentModesLabel(
  acceptedPaymentModes?: AcceptedModesFlag,
  pochiPhoneNumber?: string
): string {
  const modes = acceptedPaymentModes ?? { CASH: true, MPESA: true, CREDIT: false };
  const parts: string[] = [];
  if (modes.MPESA) {
    const num = (pochiPhoneNumber || '').trim();
    parts.push(num ? `M-Pesa / Pochi (${num})` : 'M-Pesa / Pochi la Biashara');
  }
  if (modes.CASH) {
    parts.push('Cash');
  }
  if (parts.length === 0) {
    parts.push('M-Pesa / Cash');
  }
  return parts.join(' / ');
}

export function buildProductShareText(params: {
  title: string;
  grade: 'GRADE_1' | 'GRADE_2';
  weightKg: number;
  packaging: string;
  pricePerBag: number;
  origin: string;
  description?: string;
  acceptedPaymentModes?: AcceptedModesFlag;
  pochiPhoneNumber?: string;
}): string {
  const cleanTitle = params.title.replace(/\s*\(Grade\s*[12]\)\s*$/i, '').trim();
  const gradeLabel = params.grade === 'GRADE_1' ? 'Grade 1' : 'Grade 2';
  const weightKg = params.weightKg || 20;
  const pricePerKg = Math.round(params.pricePerBag / weightKg);
  const paymentLabel = formatPaymentModesLabel(
    params.acceptedPaymentModes,
    params.pochiPhoneNumber
  );
  const descLine = params.description?.trim() ? `\n${params.description.trim()}` : '';

  return (
    `${cleanTitle} (${gradeLabel}) — ${weightKg}kg Net (${params.packaging.replace(/_/g, ' ')})\n` +
    `Origin: ${params.origin}${descLine}\n` +
    `Price: Ksh ${pricePerKg.toLocaleString()}/kg (Ksh ${Math.round(params.pricePerBag).toLocaleString()} per ${weightKg}kg net)\n` +
    `Payment: ${paymentLabel}`
  );
}

export async function shareCardScreenshot(
  viewRef: React.RefObject<React.ComponentRef<typeof View> | null>,
  fallbackText: string,
  title: string
): Promise<void> {
  if (Platform.OS !== 'web' && viewRef.current) {
    try {
      const uri = await captureRef(viewRef as Parameters<typeof captureRef>[0], {
        format: 'png',
        quality: 0.95,
        result: 'tmpfile',
      });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, {
          mimeType: 'image/png',
          dialogTitle: 'Share Product Card via WhatsApp',
          UTI: 'public.png',
        });
        return;
      }
    } catch {
      // Fall through to text share fallback
    }
  }

  await Share.share({
    message: fallbackText,
    title,
  });
}
