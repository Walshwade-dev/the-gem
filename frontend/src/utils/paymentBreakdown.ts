import { SaleTransaction } from '../types';

export function getSaleCashAmount(sale: SaleTransaction): number {
  if (sale.paymentMethod === 'CASH') return sale.totalAmount;
  if (sale.paymentMethod === 'SPLIT') return sale.cashAmount ?? 0;
  return 0;
}

export function getSaleMpesaAmount(sale: SaleTransaction): number {
  if (sale.paymentMethod === 'MPESA') return sale.totalAmount;
  if (sale.paymentMethod === 'SPLIT') return sale.mpesaAmount ?? 0;
  return 0;
}
