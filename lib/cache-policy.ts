export const CACHE_POLICY = {
  realtimeOperational: {
    staleTime: 20_000,
    gcTime: 10 * 60_000,
  },
  referenceCatalog: {
    staleTime: 120_000,
    gcTime: 15 * 60_000,
  },
  historicalAnalytics: {
    staleTime: 60_000,
    gcTime: 15 * 60_000,
  },
  auditLogs: {
    staleTime: 15_000,
    gcTime: 5 * 60_000,
  },
  savedFilters: {
    staleTime: 60_000,
    gcTime: 15 * 60_000,
  },
  notifications: {
    staleTime: 20_000,
    gcTime: 5 * 60_000,
  },
  operationalCalendar: {
    staleTime: 25_000,
    gcTime: 10 * 60_000,
  },
  globalSearch: {
    staleTime: 15_000,
    gcTime: 3 * 60_000,
  },
} as const;

