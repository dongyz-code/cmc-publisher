import { ApiError } from '@/configs/error.js';

import type { LoginStatus, PublishTaskStatus } from '@repo/types';

const LOGIN_STATUSES = new Set<LoginStatus>(['unknown', 'ready', 'login_required']);

const STATUSES = new Set<PublishTaskStatus>([
  'draft',
  'pending',
  'running',
  'success',
  'failed',
  'cancelled',
  'login_required',
]);

export function requiredText(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) throw new ApiError('参数异常');
  return value.trim();
}

export function optionalText(value: unknown) {
  if (value == null || value === '') return undefined;
  if (typeof value !== 'string') throw new ApiError('参数异常');
  const text = value.trim();
  return text || undefined;
}

export function parseLimit(value: unknown) {
  if (!value || typeof value !== 'object') throw new ApiError('参数异常');
  const current = (value as { current?: unknown }).current;
  const size = (value as { size?: unknown }).size;
  if (typeof current !== 'number' || !Number.isInteger(current) || current < 1) {
    throw new ApiError('参数异常');
  }
  if (typeof size !== 'number' || !Number.isInteger(size) || size < 1 || size > 100) {
    throw new ApiError('参数异常');
  }
  return { current, size };
}

export function parseLoginStatus(value: unknown) {
  const status = optionalText(value);
  if (status && !LOGIN_STATUSES.has(status as LoginStatus)) throw new ApiError('参数异常');
  return status as LoginStatus | undefined;
}

export function parseTaskStatus(value: unknown) {
  const status = optionalText(value);
  if (status && !STATUSES.has(status as PublishTaskStatus)) throw new ApiError('参数异常');
  return status as PublishTaskStatus | undefined;
}

export function isUniqueViolation(error: unknown) {
  if (!error || typeof error !== 'object') return false;
  if ('code' in error && (error as { code?: unknown }).code === '23505') return true;
  return error instanceof Error && /duplicate key|unique constraint/i.test(error.message);
}
