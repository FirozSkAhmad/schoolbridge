import mongoose from 'mongoose';
import { mongoUri } from '../config.js';
import { logger } from './logger.js';

export async function connectDb(uri = mongoUri) {
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri);
  logger.info({ uri: uri.replace(/\/\/[^@]*@/, '//***@') }, 'MongoDB connected');
  return mongoose.connection;
}

export async function disconnectDb() {
  await mongoose.disconnect();
}
