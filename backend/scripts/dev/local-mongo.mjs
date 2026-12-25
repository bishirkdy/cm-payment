/** Start an isolated, loopback-only native MongoDB replica set for development. */
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {MongoClient} from 'mongodb';

const data = path.resolve(import.meta.dirname, '../../.local/mongo');
fs.mkdirSync(data, {recursive: true});
const binary = process.env.MONGOD_PATH || 'mongod';
const child = spawn(binary, ['--replSet', 'rs0', '--dbpath', data, '--bind_ip', '127.0.0.1', '--port', '27017', '--logpath', path.resolve(import.meta.dirname, '../../.local/mongod.log'), '--logappend', '--quiet'], {stdio: 'ignore'});
let exitCode = null;
child.on('exit', code => {exitCode = code ?? 1;});
child.on('error', error => {console.error(`Unable to start ${binary}:`, error.message); exitCode = 1;});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function initialize() {
  let lastError;
  for (let attempt = 0; attempt < 50; attempt++) {
    if (exitCode !== null) throw Error(`mongod exited with code ${exitCode}; check whether port 27017 is already in use`);
    const client = new MongoClient('mongodb://127.0.0.1:27017/?directConnection=true', {serverSelectionTimeoutMS: 400});
    try {
      await client.connect();
      const admin = client.db('admin');
      try { await admin.command({replSetGetStatus: 1}); }
      catch (error) {
        // MongoDB 9 reports an uninitialized replica set as "not running with
        // --replSet" even though the server started with --replSet.
        if (error.codeName !== 'NotYetInitialized' && !error.message?.includes('not running with --replSet')) throw error;
        await admin.command({replSetInitiate: {_id: 'rs0', members: [{_id: 0, host: '127.0.0.1:27017'}]}});
      }
      console.log(process.argv.includes('--smoke') ? 'Local replica set started for transaction smoke test.' : 'Local replica set started. Keep this terminal open; run npm run dev in another terminal.');
      return;
    } catch (error) { lastError = error; }
    finally {await client.close();}
    await sleep(400);
  }
  throw Error(`MongoDB replica set did not start: ${lastError?.message}`);
}

async function shutdown() {
  if (exitCode !== null) return;
  const client = new MongoClient('mongodb://127.0.0.1:27017/?directConnection=true', {serverSelectionTimeoutMS: 1000});
  try {await client.connect(); await client.db('admin').command({shutdown: 1});}
  catch { /* A successful shutdown closes the connection before it can reply. */ }
  finally {await client.close();}
  if (exitCode === null) setTimeout(() => {if (exitCode === null) child.kill();}, 2000).unref();
}

try {
  await initialize();
  if (process.argv.includes('--smoke')) {
    const client = new MongoClient('mongodb://127.0.0.1:27017/cm-local-smoke?replicaSet=rs0&directConnection=true');
    try {
      await client.connect();
      await client.db().command({ping: 1});
      const session = client.startSession();
      try {await session.withTransaction(async () => {
        const collection = client.db().collection('transaction_probe');
        await collection.insertOne({probe: 'isolated'}, {session});
        await collection.deleteOne({probe: 'isolated'}, {session});
      });} finally {await session.endSession();}
      console.log('Native MongoDB ping and replica-set transaction passed.');
    } finally {await client.close(); await shutdown();}
  }
} catch (error) {console.error(error); await shutdown(); process.exitCode = 1;}
process.on('SIGINT', () => {void shutdown();});
process.on('SIGTERM', () => {void shutdown();});
