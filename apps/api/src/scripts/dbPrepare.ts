/**
 * Download the MongoDB binary EMBEDDED_DB runs on, at build time, so the server starts fast.
 *
 *   npm run db:prepare
 */
import { MongoBinary } from 'mongodb-memory-server-core';
import { embeddedBinaryDir } from '../lib/embeddedDb.js';

const path = await MongoBinary.getPath({ downloadDir: embeddedBinaryDir() });
console.log(`Built-in MongoDB is ready at ${path}`);
