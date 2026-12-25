import {addSchedule, validIsoDate, type SlrScheduleType} from './dates.js';

export interface SlrScheduleState {
  remainingPaise: number;
  installmentPaise: number;
  partialPaise: number;
  cycle: number;
  n: number;
  t: SlrScheduleType;
  start: string;
  next: string;
}

export interface SlrPaymentInput {
  cashPaise: number;
  voucherPaise: number;
  transferPaise: number;
}

export interface SlrPaymentComputation {
  duePaiseBefore: number;
  totalReceivedPaise: number;
  appliedPaise: number;
  excessPaise: number;
  remainingPaise: number;
  partialPaise: number;
  cycle: number;
  previousNext: string;
  next: string;
  nextPayment: string;
}

export function slrNext(start: string, n: number, type: SlrScheduleType): string {
  return addSchedule(start, n, type);
}

export function slrEligibleForNewAgreement(agreements: Array<{remainingPaise: number; next: string}>, today = ''): boolean {
  return agreements.every(agreement => agreement.remainingPaise <= 0
    || (validIsoDate(agreement.next) && agreement.next >= today));
}

export function computeSlrPayment(state: SlrScheduleState, payment: SlrPaymentInput, availableAdvancePaise: number): SlrPaymentComputation {
  for (const [label, value] of Object.entries(payment)) {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${label} must be a non-negative integer amount in paise`);
  }
  const totalReceivedPaise = payment.cashPaise + payment.voucherPaise + payment.transferPaise;
  if (!Number.isSafeInteger(totalReceivedPaise) || totalReceivedPaise <= 0) throw new Error('Enter a payment amount greater than zero');
  if (state.remainingPaise <= 0) throw new Error('This SLR agreement is already fully paid');
  if (payment.transferPaise > availableAdvancePaise) throw new Error('Insufficient Advance Balance');
  if (!Number.isInteger(state.cycle) || state.cycle < 1 || !Number.isInteger(state.n) || state.n < 1) throw new Error('Agreement schedule is invalid');
  const duePaiseBefore = Math.min(state.remainingPaise, Math.max(0, state.installmentPaise - state.partialPaise));
  const appliedPaise = Math.min(totalReceivedPaise, state.remainingPaise);
  const excessPaise = totalReceivedPaise - appliedPaise;
  const remainingPaise = state.remainingPaise - appliedPaise;
  let partialPaise = state.partialPaise + appliedPaise;
  let cycle = state.cycle;
  const previousNext = state.next;
  let next = state.next;
  if (partialPaise >= state.installmentPaise || remainingPaise === 0) {
    const steps = Math.max(1, Math.floor(partialPaise / state.installmentPaise));
    partialPaise = remainingPaise === 0 ? 0 : partialPaise % state.installmentPaise;
    cycle += steps;
    next = slrNext(state.start, state.n * cycle, state.t);
  }
  return {
    duePaiseBefore,
    totalReceivedPaise,
    appliedPaise,
    excessPaise,
    remainingPaise,
    partialPaise,
    cycle,
    previousNext,
    next,
    nextPayment: remainingPaise > 0 ? next : 'Completed',
  };
}
