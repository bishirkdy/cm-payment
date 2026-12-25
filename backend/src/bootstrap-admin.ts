import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import {User} from './models.js';
import {readConfig} from './config.js';
import {MongoClient} from 'mongodb';

const username = process.env.ADMIN_USERNAME;
const password = process.env.ADMIN_PASSWORD;
if (!username || !password || password.length < 12) throw Error('ADMIN_USERNAME and ADMIN_PASSWORD (12+ characters) required');
const inspected = new MongoClient(readConfig().MONGODB_URI);
try {
  await inspected.connect();
  if (inspected.db().databaseName === 'test') throw Error('Refusing to bootstrap into the unchanged legacy source database');
} finally {await inspected.close();}
await mongoose.connect(readConfig().MONGODB_URI, {autoIndex: false, autoCreate: false});
try {
  const existing = await User.findOne({username});
  if (existing) throw Error('Administrator already exists; bootstrap does not reset passwords');
  if (await User.exists({role: 'admin'})) throw Error('Administrator already exists; do not bootstrap a second account over migrated access');
  await User.create({username, passwordHash: await bcrypt.hash(password, 12), role: 'admin'});
  console.log('Administrator created');
} finally { await mongoose.disconnect(); }
