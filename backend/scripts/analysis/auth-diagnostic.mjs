// Read-only diagnosis: never log an email, hash, password, URI or document.
import mongoose from 'mongoose';
import {User} from '../../dist/models.js';

await mongoose.connect(process.env.MONGODB_URI, {autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 7000});
try {
  const source = await mongoose.connection.db.collection('users').findOne({}, {projection: {email: 1, passwordHash: 1, active: 1, role: 1}});
  const email = typeof source?.email === 'string' ? source.email.trim().toLowerCase() : '';
  const escaped = email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matched = email ? await User.findOne({email: {$regex: `^${escaped}$`, $options: 'i'}, active: true}).select('+passwordHash') : null;
  console.log(JSON.stringify({
    database: mongoose.connection.name,
    hasEmail: !!email,
    storedEmailHasWhitespace: typeof source?.email === 'string' && source.email !== source.email.trim(),
    accountActive: source?.active === true,
    accountRole: source?.role,
    queryMatched: !!matched,
    selectedHashPresent: typeof matched?.passwordHash === 'string',
    hashPrefix: typeof matched?.passwordHash === 'string' ? matched.passwordHash.slice(0, 4) : null,
    hashLength: typeof matched?.passwordHash === 'string' ? matched.passwordHash.length : null,
  }));
} finally {await mongoose.disconnect();}
