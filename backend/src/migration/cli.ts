import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {MongoClient, type Db} from 'mongodb';
import {readConfig} from '../config.js';
import {PART02_COLLECTIONS, STATE_KEY, normalizePart02State, normalizeProfiles, normalizeUsers, parseLegacySnapshot} from './transform.js';
import {PART04_COLLECTIONS, normalizePart04State} from './part04.js';
import {PART05_COLLECTIONS, normalizePart05State} from './part05.js';
import {PART07_COLLECTIONS, normalizePart07State} from './part07.js';
import {copyCollection, inventory, verifyArchives} from './archive.js';

// Every source operation in this file is read-only. Write operations only
// receive targetDb, which must be a different, initially empty database.
const targetName = process.env.MIGRATION_TARGET_DB || 'cm_centre_migrated';
const mode = process.argv[2];
if (!['--dry-run', '--execute', '--verify'].includes(mode ?? '')) throw Error('Use --dry-run, --execute or --verify');

async function analyze(sourceDb: Db) {
  const snapshot = await sourceDb.collection('cm_v252_vanilla_snapshots').findOne({}, {sort: {version: -1, updatedAt: -1}});
  if (!snapshot || !snapshot.values || typeof snapshot.values[STATE_KEY] !== 'string') throw Error('Expected a versioned legacy browser-state snapshot');
  const parsed = parseLegacySnapshot(snapshot.values[STATE_KEY]);
  const userDocs = await sourceDb.collection('users').find({}).toArray();
  const users = normalizeUsers(userDocs);
  const profiles = normalizeProfiles(parsed.state);
  const part02 = normalizePart02State(parsed.state, profiles);
  const part04 = normalizePart04State({profiles, bills: part02.bills, bookIssues: part02.bookIssues});
  const part05 = normalizePart05State(parsed.state);
  const part07 = normalizePart07State(parsed.state, profiles, part02.digitalBooks);
  const original = await inventory(sourceDb);
  return {snapshot, parsed, users, profiles, part02, part04, part05, part07, original};
}

function backupGate(sourceName: string) {
  if (sourceName !== 'test' || targetName !== 'cm_centre_migrated' || process.env.MIGRATION_CONFIRM !== 'COPY_test_TO_cm_centre_migrated')
    throw Error('Source and target must be explicitly confirmed; existing database remains untouched');
  if (process.env.MIGRATION_WRITES_PAUSED !== 'YES') throw Error('Confirm old-application writes are paused before the final copy');
  if (process.env.MIGRATION_RESTORE_VERIFIED !== 'YES') throw Error('A backup must be restored and checked in an isolated environment first');
  const archive = process.env.MIGRATION_BACKUP_FILE;
  const expected = process.env.MIGRATION_BACKUP_SHA256;
  if (!archive || !path.isAbsolute(archive) || !expected || !/^[a-f0-9]{64}$/i.test(expected)) throw Error('Provide an absolute backup path and its SHA-256 checksum');
  return {archive, expected};
}

const uri = process.env.MIGRATION_SOURCE_URI || readConfig().MONGODB_URI;
const client = new MongoClient(uri, {serverSelectionTimeoutMS: 10000});
try {
  await client.connect();
  const source = client.db();
  if (source.databaseName === targetName) throw Error('Source and target database names must differ');
  const target = client.db(targetName);
  const data = await analyze(source);
  const report = {
    executedAt: new Date().toISOString(),
    sourceDatabase: source.databaseName,
    targetDatabase: targetName,
    sourceCollections: data.original,
    snapshotVersion: data.snapshot.version,
    snapshotSha256: data.parsed.sha256,
    stateArrayCounts: data.parsed.arrayCounts,
    normalizedUsers: data.users.length,
    normalizedProfiles: data.profiles.length,
    normalizedPart02: Object.fromEntries(Object.entries(data.part02).map(([name, values]) => [name, values.length])),
    normalizedPart04: {
      profileFinanceConfigs: data.part04.profileFinanceConfigs.length,
      categoryThresholdConfigs: data.part04.categoryThresholdConfigs.length,
      fieldBillFinancials: data.part04.fieldBillFinancials.length,
      categoryHistories: data.part04.categoryHistories.length,
      skippedBills: data.part04.skippedBills,
      pendingBillsExcluded: data.part04.pendingBillsExcluded,
    },
    normalizedPart05: Object.fromEntries(Object.entries(data.part05).map(([name, values]) => [name, values.length])),
    normalizedPart07: Object.fromEntries(Object.entries(data.part07).filter(([name]) => name !== 'unresolved').map(([name, values]) => [name, values.length])),
    unresolvedPart07: data.part07.unresolved,
    status: 'DRY_RUN_ONLY',
    note: 'No source data was written. Unmapped fields and entities are retained in full in legacy archives; business parity is not certified.',
  };
  if (mode === '--execute') {
    if (data.part07.unresolved.length) throw Error(`Resolve ${data.part07.unresolved.length} unmapped Digital Payment records in a staging copy before writable migration`);
    const {archive, expected} = backupGate(source.databaseName);
    const hash = crypto.createHash('sha256');
    for await (const chunk of fs.createReadStream(archive)) hash.update(chunk);
    if (hash.digest('hex').toLowerCase() !== expected.toLowerCase()) throw Error('Backup checksum mismatch');
    if ((await target.listCollections({}, {nameOnly: true}).toArray()).length) throw Error('Target database is not empty; no overwrite or automatic cleanup is allowed');
    for (const name of Object.keys(data.original)) await copyCollection(source, target, name);
    const stateRecords = Object.entries(data.parsed.state).filter(([, value]) => Array.isArray(value))
      .flatMap(([domain, values]) => (values as unknown[]).map((value, ordinal) => ({domain, ordinal, payloadJson: JSON.stringify(value)})));
    if (stateRecords.length) await target.collection('legacy_state_records').insertMany(stateRecords);
    await target.collection<{_id: string; raw: string; sha256: string; sourceVersion: number}>('legacy_state_snapshots').insertOne({_id: 'current', raw: data.parsed.raw, sha256: data.parsed.sha256, sourceVersion: data.snapshot.version});
    if (data.users.length) await target.collection('users').insertMany(data.users);
    if (data.profiles.length) await target.collection('profiles').insertMany(data.profiles);
    for (const [name, values] of Object.entries(data.part02)) {
      if (values.length) await target.collection(PART02_COLLECTIONS[name as keyof typeof PART02_COLLECTIONS]).insertMany(values as Array<Record<string, unknown>>);
    }
    for (const [name, values] of Object.entries({
      profileFinanceConfigs: data.part04.profileFinanceConfigs,
      categoryThresholdConfigs: data.part04.categoryThresholdConfigs,
      fieldBillFinancials: data.part04.fieldBillFinancials,
      categoryHistories: data.part04.categoryHistories,
    })) {
      if (values.length) await target.collection(PART04_COLLECTIONS[name as keyof typeof PART04_COLLECTIONS]).insertMany(values as Array<Record<string, unknown>>);
    }
    for (const [name, values] of Object.entries(data.part05)) {
      if (values.length) await target.collection(PART05_COLLECTIONS[name as keyof typeof PART05_COLLECTIONS]).insertMany(values as Array<Record<string, unknown>>);
    }
    for (const [name, values] of Object.entries(data.part07)) {
      if (name === 'unresolved') continue;
      if (values.length) await target.collection(PART07_COLLECTIONS[name as keyof typeof PART07_COLLECTIONS]).insertMany(values as Array<Record<string, unknown>>);
    }
    await target.collection('users').createIndex({email: 1}, {unique: true, sparse: true});
    await target.collection('profiles').createIndex({legacyId: 1}, {unique: true});
    await target.collection(PART04_COLLECTIONS.profileFinanceConfigs).createIndex({profileId: 1}, {unique: true});
    await target.collection(PART04_COLLECTIONS.profileFinanceConfigs).createIndex({profileLegacyId: 1});
    await target.collection(PART04_COLLECTIONS.categoryThresholdConfigs).createIndex({key: 1}, {unique: true});
    await target.collection(PART04_COLLECTIONS.fieldBillFinancials).createIndex({billId: 1}, {unique: true});
    await target.collection(PART04_COLLECTIONS.fieldBillFinancials).createIndex({operationId: 1}, {unique: true});
    await target.collection(PART04_COLLECTIONS.fieldBillFinancials).createIndex({profileId: 1});
    await target.collection(PART04_COLLECTIONS.fieldBillFinancials).createIndex({profileLegacyId: 1});
    await target.collection(PART04_COLLECTIONS.categoryHistories).createIndex({profileId: 1, createdAt: -1});
    await target.collection(PART05_COLLECTIONS.boxUnits).createIndex({legacyId: 1}, {unique: true});
    await target.collection(PART05_COLLECTIONS.boxUnits).createIndex({serial: 1}, {unique: true, sparse: true});
    await target.collection(PART05_COLLECTIONS.boxUnits).createIndex({location: 1, profileLegacyId: 1, type: 1});
    await target.collection(PART05_COLLECTIONS.boxUnits).createIndex({location: 1, customerLegacyId: 1});
    await target.collection(PART05_COLLECTIONS.boxOrders).createIndex({legacyId: 1}, {unique: true});
    await target.collection(PART05_COLLECTIONS.boxTypes).createIndex({name: 1}, {unique: true});
    await target.collection(PART05_COLLECTIONS.boxTypes).createIndex({serialPrefix: 1}, {unique: true, partialFilterExpression: {serialPrefix: {$gt: ''}}});
    await target.collection(PART05_COLLECTIONS.boxInventoryConfigs).createIndex({_id: 1}, {unique: true});
    await target.collection('boxcustomers').createIndex({legacyId: 1}, {unique: true});
    await target.collection('boxcustomers').createIndex({identityKey: 1}, {unique: true, sparse: true});
    await target.collection('boxcollections').createIndex({legacyId: 1}, {unique: true});
    await target.collection('boxcollections').createIndex({operationId: 1}, {unique: true, sparse: true});
    await target.collection('boxmoves').createIndex({legacyId: 1}, {unique: true});
    await target.collection('boxmoves').createIndex({operationId: 1}, {unique: true, sparse: true});
    await target.collection('boxoperations').createIndex({operationId: 1}, {unique: true});
    await target.collection(PART02_COLLECTIONS.digitalBooks).createIndex({legacyId: 1}, {unique: true});
    await target.collection(PART02_COLLECTIONS.digitalBooks).createIndex({profileLegacyId: 1});
    await target.collection(PART02_COLLECTIONS.digitalBooks).createIndex({normalizedBookNo: 1});
    await target.collection(PART02_COLLECTIONS.digitalBooks).createIndex({normalizedType: 1, normalizedBookNo: 1},
      {unique: true, partialFilterExpression: {normalizedType: {$gt: ''}, normalizedBookNo: {$gt: ''}}});
    await target.collection(PART07_COLLECTIONS.digitalCustomers).createIndex({identityKey: 1}, {unique: true, sparse: true});
    await target.collection(PART07_COLLECTIONS.digitalPurposes).createIndex({normalizedName: 1, ownerProfileLegacyId: 1}, {unique: true});
    await target.collection(PART07_COLLECTIONS.digitalReceipts).createIndex({operationId: 1}, {unique: true});
    await target.collection(PART07_COLLECTIONS.digitalReceipts).createIndex({bookId: 1, leaf: 1}, {unique: true});
    await target.collection(PART07_COLLECTIONS.digitalBookMovements).createIndex({operationId: 1}, {unique: true});
    await target.collection(PART07_COLLECTIONS.digitalHandovers).createIndex({legacyId: 1}, {unique: true});
  await target.collection(PART07_COLLECTIONS.digitalHandovers).createIndex({operationId: 1}, {unique: true, sparse: true});
  await target.collection('adminhandovers').createIndex({legacyId: 1}, {unique: true});
  await target.collection('adminhandovers').createIndex({operationId: 1}, {unique: true, sparse: true});
  await target.collection('booktypeissuebalances').createIndex({profileLegacyId: 1, normalizedBookType: 1}, {unique: true});
    await target.collection('digitaloperations').createIndex({operationId: 1}, {unique: true});
    await target.collection(PART02_COLLECTIONS.billDrafts).createIndex({legacyId: 1}, {unique: true});
    await target.collection(PART02_COLLECTIONS.billDrafts).createIndex({profileLegacyId: 1, billType: 1});
    await target.collection(PART02_COLLECTIONS.billDrafts).createIndex({operationId: 1}, {unique: true, sparse: true});
    await target.collection(PART02_COLLECTIONS.billDrafts).createIndex({operationIds: 1}, {unique: true, sparse: true});
    await target.collection('bills').createIndex({operationId: 1}, {unique: true, sparse: true});
    await target.collection('bookreturns').createIndex({operationId: 1}, {unique: true, sparse: true});
    await target.collection('sequences').createIndex({key: 1}, {unique: true});
    await verifyArchives(target, data.original);
    const currentSource = await inventory(source);
    if (JSON.stringify(currentSource) !== JSON.stringify(data.original)) throw Error('Source changed during migration; keep source active and do not cut over');
    report.status = 'COPIED_AND_ARCHIVES_RECONCILED';
  }
  if (mode === '--verify') {
    await verifyArchives(target, data.original);
    const snapshot = await target.collection<{_id: string; raw: string; sha256: string}>('legacy_state_snapshots').findOne({_id: 'current'});
    if (snapshot?.sha256 !== data.parsed.sha256 || snapshot?.raw !== data.parsed.raw) throw Error('Legacy state snapshot differs from the source');
    if (await target.collection('users').countDocuments({}) !== data.users.length || await target.collection('profiles').countDocuments({}) !== data.profiles.length) throw Error('Normalized user or profile count mismatch');
    for (const [name, values] of Object.entries(data.part02)) {
      if (await target.collection(PART02_COLLECTIONS[name as keyof typeof PART02_COLLECTIONS]).countDocuments({}) !== values.length) throw Error(`Normalized Part 02 count mismatch for ${name}`);
    }
    for (const [name, values] of Object.entries({
      profileFinanceConfigs: data.part04.profileFinanceConfigs,
      categoryThresholdConfigs: data.part04.categoryThresholdConfigs,
      fieldBillFinancials: data.part04.fieldBillFinancials,
      categoryHistories: data.part04.categoryHistories,
    })) {
      if (await target.collection(PART04_COLLECTIONS[name as keyof typeof PART04_COLLECTIONS]).countDocuments({}) !== values.length) throw Error(`Normalized Part 04 count mismatch for ${name}`);
    }
    for (const [name, values] of Object.entries(data.part05)) {
      if (await target.collection(PART05_COLLECTIONS[name as keyof typeof PART05_COLLECTIONS]).countDocuments({}) !== values.length) throw Error(`Normalized Part 05 count mismatch for ${name}`);
    }
    for (const [name, values] of Object.entries(data.part07)) {
      if (name === 'unresolved') continue;
      if (await target.collection(PART07_COLLECTIONS[name as keyof typeof PART07_COLLECTIONS]).countDocuments({}) !== values.length)
        throw Error(`Normalized Part 07 count mismatch for ${name}`);
    }
    report.status = 'ARCHIVES_RECONCILED';
  }
  const reportFile = path.resolve('docs', mode === '--dry-run' ? 'MIGRATION_DRY_RUN.json' : mode === '--execute' ? 'MIGRATION_COPY_REPORT.json' : 'MIGRATION_VERIFICATION.json');
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {await client.close();}
