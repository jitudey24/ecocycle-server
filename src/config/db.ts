import { Db, MongoClient } from 'mongodb';
import { env } from './env.js';

let client: MongoClient | null = null;
let db: Db | null = null;

export const connectDB = async (): Promise<Db> => {
  if (db) {
    return db;
  }

  client = new MongoClient(env.MONGODB_URI);
  await client.connect();

  db = client.db(env.DB_NAME);
  await db.command({ ping: 1 });

  console.log(`Connected to MongoDB database: ${env.DB_NAME}`);
  return db;
};

export const getDB = (): Db => {
  if (!db) {
    throw new Error('Database not initialized. Call connectDB() first.');
  }
  return db;
};

export const getMongoClient = (): MongoClient => {
  if (!client) {
    throw new Error('MongoClient not initialized. Call connectDB() first.');
  }
  return client;
};

export const closeDB = async (): Promise<void> => {
  if (client) {
    await client.close();
    client = null;
    db = null;
    console.log('MongoDB connection closed.');
  }
};
