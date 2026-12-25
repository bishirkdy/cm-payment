import crypto from 'node:crypto';
import {EJSON} from 'bson';
import {type Db, type Document} from 'mongodb';

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, canonical(entry)]));
  return value;
}

export async function fingerprint(db: Db, name: string) {
  const sha = crypto.createHash('sha256');
  let count = 0;
  for await (const doc of db.collection(name).find({}).sort({_id: 1})) {
    sha.update(JSON.stringify(canonical(EJSON.serialize(doc, {relaxed: false})))).update('\n');
    count++;
  }
  return {count, sha256: sha.digest('hex')};
}

export async function inventory(db: Db) {
  const names = (await db.listCollections({}, {nameOnly: true}).toArray()).map(c => c.name).sort();
  const collections: Record<string, {count: number; sha256: string}> = {};
  for (const name of names) collections[name] = await fingerprint(db, name);
  return collections;
}

export async function copyCollection(sourceDb: Db, targetDb: Db, sourceName: string) {
  const destination = targetDb.collection(`legacy_source__${sourceName}`);
  let batch: Document[] = [];
  for await (const doc of sourceDb.collection(sourceName).find({}).sort({_id: 1})) {
    batch.push(doc);
    if (batch.length >= 100) {await destination.insertMany(batch, {ordered: true}); batch = [];}
  }
  if (batch.length) await destination.insertMany(batch, {ordered: true});
  if (!await targetDb.listCollections({name: destination.collectionName}, {nameOnly: true}).hasNext()) await targetDb.createCollection(destination.collectionName);
}

export async function verifyArchives(targetDb: Db, source: Record<string, {count: number; sha256: string}>) {
  for (const [name, expected] of Object.entries(source)) {
    const actual = await fingerprint(targetDb, `legacy_source__${name}`);
    if (actual.count !== expected.count || actual.sha256 !== expected.sha256) throw Error(`Archived collection did not reconcile: ${name}`);
  }
}
