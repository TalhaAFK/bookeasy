'use client';

import type {
  BookingDto,
  BookingListQuery,
  BusinessDto,
  ServiceDto,
  StaffDto,
  StatsDto,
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
  /** Every booking list and stat: a booking change invalidates all of them at once. */
  bookingData: (bid: string) => ['business', bid, 'bookings'] as const,
  bookings: (bid: string, query: BookingListQuery) =>
    ['business', bid, 'bookings', 'list', query] as const,
  stats: (bid: string) => ['business', bid, 'bookings', 'stats'] as const,
  billing: (bid: string) => ['business', bid, 'billing'] as const,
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

export const useBookings = (bid: string, query: BookingListQuery) =>
  useQuery({
    queryKey: keys.bookings(bid, query),
    queryFn: () => {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined) params.set(key, String(value));
      }
      return api<BookingDto[]>(`/businesses/${bid}/bookings?${params}`);
    },
    // Keep showing the previous list while a new tab or filter loads: no flash.
    placeholderData: (previous) => previous,
    // New public bookings arrive without this page knowing; check every minute.
    refetchInterval: 60_000,
  });

export const useStats = (bid: string, enabled = true) =>
  useQuery({
    queryKey: keys.stats(bid),
    queryFn: () => api<StatsDto>(`/businesses/${bid}/stats?weeks=8`),
    enabled,
  });
