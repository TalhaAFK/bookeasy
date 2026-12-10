'use client';

import type {
  BusinessDto,
  ServiceDto,
  StaffDto,
  TimeOffDto,
  WorkingInterval,
} from '@bookeasy/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';

/** Query keys in one place, so mutations invalidate exactly what they changed. */
export const keys = {
  business: (bid: string) => ['business', bid] as const,
  services: (bid: string) => ['business', bid, 'services'] as const,
  staff: (bid: string) => ['business', bid, 'staff'] as const,
  hours: (bid: string, staffId: string) => ['business', bid, 'staff', staffId, 'hours'] as const,
  timeOff: (bid: string) => ['business', bid, 'time-off'] as const,
};

export const useBusinessDetails = (bid: string) =>
  useQuery({ queryKey: keys.business(bid), queryFn: () => api<BusinessDto>(`/businesses/${bid}`) });

/** Includes inactive services; pages filter as needed. */
export const useServices = (bid: string) =>
  useQuery({
    queryKey: keys.services(bid),
    queryFn: () => api<ServiceDto[]>(`/businesses/${bid}/services?includeInactive=true`),
  });

export const useStaff = (bid: string) =>
  useQuery({
    queryKey: keys.staff(bid),
    queryFn: () => api<StaffDto[]>(`/businesses/${bid}/staff?includeInactive=true`),
  });

export const useHours = (bid: string, staffId: string | null) =>
  useQuery({
    queryKey: keys.hours(bid, staffId ?? ''),
    queryFn: () => api<WorkingInterval[]>(`/businesses/${bid}/staff/${staffId}/hours`),
    enabled: staffId !== null,
  });

export const useTimeOff = (bid: string) =>
  useQuery({
    queryKey: keys.timeOff(bid),
    queryFn: () =>
      api<TimeOffDto[]>(`/businesses/${bid}/time-off?from=${new Date().toISOString()}`),
  });
