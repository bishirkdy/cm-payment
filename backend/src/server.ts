import mongoose from 'mongoose';
import {readConfig} from './config.js';
import {app} from './app.js';
import './models.js';
import {isLegacyReadOnly} from './auth.js';

const config = readConfig();
// Legacy source must remain read-only while it is connected for migration audit.
await mongoose.connect(config.MONGODB_URI, {serverSelectionTimeoutMS: 10000, autoIndex: false, autoCreate: false});
if (!isLegacyReadOnly() && mongoose.connection.name !== 'test') {
  // Apply indexes only after connecting to the separate migrated database.
  // Ensure every write model's unique and lookup indexes exist before serving
  // traffic. autoIndex is deliberately disabled while connecting to the
  // preserved legacy source, which must never receive new indexes.
  await Promise.all(mongoose.modelNames().map(name => mongoose.model(name).createIndexes()));
}
const server = app.listen(config.PORT, () => console.log(`API listening on ${config.PORT}`));
async function shutdown() {
  server.close(async () => { await mongoose.disconnect(); process.exit(0); });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
