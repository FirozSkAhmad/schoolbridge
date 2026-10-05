/**
 * Download the MongoDB binary DEMO_MODE runs on, at build time, so the demo starts fast.
 *
 *   npm run demo:prepare
 */
import { MongoBinary } from 'mongodb-memory-server-core';
import { demoBinaryDir } from '../lib/demo.js';

const path = await MongoBinary.getPath({ downloadDir: demoBinaryDir() });
console.log(`MongoDB for the demo is ready at ${path}`);
