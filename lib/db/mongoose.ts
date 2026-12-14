import mongoose from 'mongoose';

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
}

declare global {
  var __asikMongooseCache: MongooseCache | undefined;
}

const cached: MongooseCache = global.__asikMongooseCache ?? {
  conn: null,
  promise: null,
};
global.__asikMongooseCache = cached;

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

export async function connectToDatabase(): Promise<typeof mongoose> {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    throw new DatabaseConfigurationError();
  }

  if (cached.conn && mongoose.connection.readyState === 1) {
    return cached.conn;
  }

  if (!cached.promise) {
    cached.promise = mongoose
      .connect(uri, {
        bufferCommands: false,
        maxPoolSize: 10,
        serverSelectionTimeoutMS: 8000,
      })
      .then((m) => m)
      .catch((err) => {
        cached.promise = null;
        throw err;
      });
  }

  cached.conn = await cached.promise;
  return cached.conn;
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
