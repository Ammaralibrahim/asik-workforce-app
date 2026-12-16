import mongoose from 'mongoose';
import { logStructured } from '@/lib/logger';

export const MONGO_POOL_CONFIG = {
  bufferCommands: false,
  maxPoolSize: 20,
  minPoolSize: 2,
  serverSelectionTimeoutMS: 8000,
  connectTimeoutMS: 10000,
  socketTimeoutMS: 30000,
  heartbeatFrequencyMS: 10000,
  maxIdleTimeMS: 60000,
  retryReads: true,
  retryWrites: true,
} as const;

interface DatabaseRuntimeMetrics {
  reconnectCount: number;
  lastConnectedAt: string | null;
  lastDisconnectedAt: string | null;
  lastError: string | null;
  listenersAttached: boolean;
}

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
}

declare global {
  var __asikMongooseCache: MongooseCache | undefined;
  var __asikDbMetrics: DatabaseRuntimeMetrics | undefined;
}

const cached: MongooseCache = global.__asikMongooseCache ?? {
  conn: null,
  promise: null,
};
global.__asikMongooseCache = cached;

const metrics: DatabaseRuntimeMetrics = global.__asikDbMetrics ?? {
  reconnectCount: 0,
  lastConnectedAt: null,
  lastDisconnectedAt: null,
  lastError: null,
  listenersAttached: false,
};
global.__asikDbMetrics = metrics;

export class DatabaseConfigurationError extends Error {
  public readonly code = 'MISSING_MONGODB_URI';
  constructor(
    message = 'MongoDB Atlas connection string (MONGODB_URI) is not configured in environment variables.'
  ) {
    super(message);
    this.name = 'DatabaseConfigurationError';
  }
}

export function isMongoConfigured(): boolean {
  return Boolean(process.env.MONGODB_URI && process.env.MONGODB_URI.trim().length > 0);
}

function attachConnectionLifecycleListeners(): void {
  if (metrics.listenersAttached) return;
  metrics.listenersAttached = true;

  mongoose.connection.on('connected', () => {
    metrics.lastConnectedAt = new Date().toISOString();
    metrics.lastError = null;
  });

  mongoose.connection.on('reconnected', () => {
    metrics.reconnectCount += 1;
    metrics.lastConnectedAt = new Date().toISOString();
    metrics.lastError = null;
    logStructured('warn', 'mongodb_reconnected', {
      reconnectCount: metrics.reconnectCount,
    });
  });

  mongoose.connection.on('disconnected', () => {
    metrics.lastDisconnectedAt = new Date().toISOString();
    cached.conn = null;
    logStructured('warn', 'mongodb_disconnected', {
      lastConnectedAt: metrics.lastConnectedAt,
    });
  });

  mongoose.connection.on('error', (err) => {
    metrics.lastError = err instanceof Error ? err.message : String(err);
    cached.promise = null;
    logStructured('error', 'mongodb_connection_error', {
      error: metrics.lastError,
    });
  });
}

export async function connectToDatabase(): Promise<typeof mongoose> {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    throw new DatabaseConfigurationError();
  }

  attachConnectionLifecycleListeners();

  if (cached.conn && mongoose.connection.readyState === 1) {
    return cached.conn;
  }

  if (mongoose.connection.readyState === 1) {
    cached.conn = mongoose;
    return mongoose;
  }

  if (!cached.promise) {
    cached.promise = mongoose
      .connect(uri, {
        ...MONGO_POOL_CONFIG,
      })
      .then((m) => {
        metrics.lastConnectedAt = new Date().toISOString();
        metrics.lastError = null;
        return m;
      })
      .catch((err) => {
        cached.promise = null;
        metrics.lastError = err instanceof Error ? err.message : String(err);
        throw err;
      });
  }

  cached.conn = await cached.promise;
  return cached.conn;
}

const TRANSIENT_ERROR_NAMES = new Set([
  'MongoNetworkError',
  'MongoNetworkTimeoutError',
  'MongoServerSelectionError',
  'MongoWaitQueueTimeoutError',
  'MongoPoolClearedError',
]);

const TRANSIENT_MESSAGE_FRAGMENTS = [
  'econnreset',
  'etimedout',
  'econnrefused',
  'socket hang up',
  'topology is closed',
  'server selection timed out',
  'connection timed out',
  'buffering timed out',
];

export function isTransientDatabaseError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as {
    name?: unknown;
    message?: unknown;
    errorLabels?: unknown;
  };

  if (typeof candidate.name === 'string' && TRANSIENT_ERROR_NAMES.has(candidate.name)) {
    return true;
  }

  if (Array.isArray(candidate.errorLabels)) {
    if (
      candidate.errorLabels.includes('TransientTransactionError') ||
      candidate.errorLabels.includes('RetryableWriteError')
    ) {
      return true;
    }
  }

  if (typeof candidate.message === 'string') {
    const lower = candidate.message.toLowerCase();
    return TRANSIENT_MESSAGE_FRAGMENTS.some((frag) => lower.includes(frag));
  }

  return false;
}

export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleepImpl?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

export async function withDatabaseRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
  const baseDelayMs = Math.max(1, options.baseDelayMs ?? 120);
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? 1000);
  const sleep = options.sleepImpl ?? defaultSleep;

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      if (attempt >= maxAttempts || !isTransientDatabaseError(err)) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * 40);
      const delay = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1) + jitter);
      await sleep(delay);
    }
  }

  throw lastError;
}

export function supportsTransactions(): boolean {
  try {
    const client = mongoose.connection.getClient();
    const topology = (client as unknown as { topology?: { description?: { type?: string } } })
      ?.topology;
    const type = topology?.description?.type;
    return type === 'ReplicaSetWithPrimary' || type === 'Sharded' || type === 'LoadBalanced';
  } catch {
    return false;
  }
}

export interface DatabaseDiagnostics {
  state: 'disconnected' | 'connected' | 'connecting' | 'disconnecting' | 'unknown';
  readyState: number;
  reconnectCount: number;
  lastConnectedAt: string | null;
  lastDisconnectedAt: string | null;
  lastError: string | null;
  pool: {
    maxPoolSize: number;
    minPoolSize: number;
    bufferCommands: boolean;
  };
}

export function getDatabaseDiagnostics(): DatabaseDiagnostics {
  const readyState = mongoose.connection?.readyState ?? 0;
  const stateMap: Record<number, DatabaseDiagnostics['state']> = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting',
  };

  return {
    state: stateMap[readyState] ?? 'unknown',
    readyState,
    reconnectCount: metrics.reconnectCount,
    lastConnectedAt: metrics.lastConnectedAt,
    lastDisconnectedAt: metrics.lastDisconnectedAt,
    lastError: metrics.lastError,
    pool: {
      maxPoolSize: MONGO_POOL_CONFIG.maxPoolSize,
      minPoolSize: MONGO_POOL_CONFIG.minPoolSize,
      bufferCommands: MONGO_POOL_CONFIG.bufferCommands,
    },
  };
}
