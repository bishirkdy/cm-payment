// Uses a brand-new native MongoDB process, random loopback port and synthetic
// records. It never reads .env or connects to the owner's real database.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import {promisify} from 'node:util';
import {MongoClient, Decimal128, ObjectId} from 'mongodb';
import {chromium} from 'playwright-core';
import {copyCollection, inventory, verifyArchives} from '../../dist/migration/archive.js';

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-archive-smoke-'));
const port = await new Promise((resolve, reject) => {
  const listener = net.createServer();
  listener.once('error', reject);
  listener.listen(0, '127.0.0.1', () => {const value = listener.address().port; listener.close(() => resolve(value));});
});
const uri = `mongodb://127.0.0.1:${port}/?directConnection=true`;
const child = spawn(process.env.MONGOD_PATH || 'mongod', ['--dbpath', folder, '--replSet', 'rsSmoke', '--bind_ip', '127.0.0.1', '--port', String(port), '--logpath', path.join(folder, 'mongod.log'), '--quiet'], {stdio: 'ignore'});
let exited = false;
child.on('exit', () => {exited = true;});
child.on('error', () => {exited = true;});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function freePort() {return new Promise((resolve, reject) => {const socket=net.createServer();socket.once('error',reject);socket.listen(0,'127.0.0.1',()=>{const value=socket.address().port;socket.close(()=>resolve(value));});});}
let client;
try {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (exited) throw Error('Isolated mongod did not start');
    const probe = new MongoClient(uri, {serverSelectionTimeoutMS: 400});
    try {await probe.connect(); await probe.db('admin').command({replSetInitiate: {_id: 'rsSmoke', members: [{_id: 0, host: `127.0.0.1:${port}`} ]}}); await probe.close(); break;}
    catch (error) {await probe.close(); if (attempt === 49) throw error; await sleep(300);}
  }
  client = new MongoClient(uri.replace('/?', '/source?'), {serverSelectionTimeoutMS: 1000});
  await client.connect();
  let primary = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    if ((await client.db('admin').command({hello: 1})).isWritablePrimary) {primary = true; break;}
    await sleep(250);
  }
  if (!primary) throw Error('Isolated replica set did not elect its primary');
  const source = client.db('source'), target = client.db('archive');
  await source.collection('records').insertMany([{name: 'sample', amount: Decimal128.fromString('1.25'), nested: {date: new Date('2020-01-01')}}, {name: 'sample-2', nested: {values: ['a', 'b']}}]);
  await source.createCollection('empty');
  const before = await inventory(source);
  for (const name of Object.keys(before)) await copyCollection(source, target, name);
  await verifyArchives(target, before);
  if (await target.collection('legacy_source__records').countDocuments({}) !== 2) throw Error('Archive record count changed');
  const [{default: mongoose}, {default: bcrypt}, {default: request}, {app}, {STATE_KEY}] = await Promise.all([
    import('mongoose'), import('bcryptjs'), import('supertest'), import('../../dist/app.js'), import('../../dist/migration/transform.js'),
  ]);
  const original = client.db('test'); // Synthetic fixtures on this independent process only.
  const hash = (await bcrypt.hash('fixture-password', 4)).replace(/^\$2b\$/, '$2a$');
  await original.collection('users').insertOne({_id: new ObjectId(), email: 'fixture@example.org', passwordHash: hash, active: true, role: 'Admin'});
  const salt = crypto.randomBytes(16).toString('base64url');
  const derived = await promisify(crypto.scrypt)('different-fixture-password', salt, 64);
  await original.collection('cm_v252_users').insertOne({_id: 'legacy-fixture', username: 'legacy-fixture', passwordHash: `scrypt$${salt}$${derived.toString('base64url')}`, active: true, role: 'admin'});
  const state = JSON.stringify({
    profiles: [{id: 'P-1', name: 'Fixture Profile', mobile: '123', status: 'Active', subData: {partner_ledger: {advance: '1.50', entries: []}, personal: {place: 'Sample Place'}}}],
    people: [{id: 'PE-1', name: 'Fixture Person', mobile: '234', date: '01/01/2026'}],
    books: [{id: 'BK-1', bookNo: '100', type: 'MB', status: 'Issued', leafRanges: [{start: 1, end: 10}]}],
    boxes: [{id: 'BX-1', boxNo: '200', type: 'Large', status: 'Fresh'}],
    bills: [{id: 'B-1', billNo: '9', date: '01/01/2026', profileName: 'Fixture Profile', totalAmount: 25}],
    archivedBills: [], payments: [{id: 'PAY-1', date: '01/01/2026', name: 'Fixture Profile', category: 'profile', direction: 'receive', amount: 25}],
    paymentsProfileSheet: [], bookIssues: [], pressOrders: [], handovers: [{date: '01/01/2026', by: 'A', to: 'B', cash: 25}], officeStocks220: [],
  });
  await original.collection('cm_v252_vanilla_snapshots').insertOne({version: 1, values: {[STATE_KEY]: state}});
  process.env.MONGODB_URI = `mongodb://127.0.0.1:${port}/test?directConnection=true`;
  process.env.WEB_ORIGIN = 'http://localhost:5173';
  await mongoose.connect(process.env.MONGODB_URI, {autoCreate: false, autoIndex: false});
  try {
    const login = await request(app).post('/api/v1/auth/login').set('Origin', process.env.WEB_ORIGIN).send({username: 'fixture@example.org', password: 'fixture-password'});
    if (login.status !== 200 || login.body.mode !== 'legacy-readonly') throw Error(`Synthetic email login failed: HTTP ${login.status}`);
    const cookie = login.headers['set-cookie']?.[0]?.split(';')[0];
    if (!cookie) throw Error('Login did not set its HttpOnly session cookie');
    const me = await request(app).get('/api/v1/auth/me').set('Cookie', cookie);
    const profiles = await request(app).get('/api/v1/profiles').set('Cookie', cookie);
    const count = await request(app).get('/api/v1/profiles/count').set('Cookie', cookie);
    const summary = await request(app).get('/api/v1/legacy/summary').set('Cookie', cookie);
    const books = await request(app).get('/api/v1/legacy/records/books?q=100').set('Cookie', cookie);
    const search = await request(app).get('/api/v1/legacy/search?kind=leaf&q=9').set('Cookie', cookie);
    const blocked = await request(app).post('/api/v1/profiles').set('Origin', process.env.WEB_ORIGIN).set('Cookie', cookie).send({name: 'Not saved', mobile: '987'});
    if (me.status !== 200 || profiles.status !== 200 || profiles.body.length !== 1 || count.body.count !== 1 || summary.body.books !== 1 || books.body[0]?.bookNo !== '100' || search.body.length !== 1 || blocked.status !== 409) throw Error('Synthetic legacy read-only routes failed');
    const legacy = await request(app).post('/api/v1/auth/login').set('Origin', process.env.WEB_ORIGIN).send({username: 'legacy-fixture', password: 'different-fixture-password'});
    const legacyCookie = legacy.headers['set-cookie']?.[0]?.split(';')[0];
    if (legacy.status !== 200 || legacy.body.username !== 'legacy-fixture' || !legacyCookie) throw Error(`Synthetic legacy username login failed: HTTP ${legacy.status}`);
    const legacyMe = await request(app).get('/api/v1/auth/me').set('Cookie', legacyCookie);
    if (legacyMe.status !== 200 || legacyMe.body.username !== 'legacy-fixture') throw Error('Legacy username session could not read its account');
    const apiPort = await freePort(), webPort = await freePort();
    const webRoot = path.resolve(import.meta.dirname, '../../../frontend');
    const apiProcess = spawn(process.execPath, ['dist/server.js'], {cwd: path.resolve(import.meta.dirname, '../..'), env: {...process.env, PORT: String(apiPort), WEB_ORIGIN: `http://127.0.0.1:${webPort}`, MONGODB_URI: process.env.MONGODB_URI}, stdio: 'ignore'});
    const webProcess = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], {cwd: webRoot, env: {...process.env, VITE_API_TARGET: `http://127.0.0.1:${apiPort}`}, stdio: 'ignore'});
    let browser;
    try {
      let ready = false;
      for (let attempt = 0; attempt < 80; attempt++) {
        try {
          const [apiReady, webReady] = await Promise.all([fetch(`http://127.0.0.1:${apiPort}/ready`), fetch(`http://127.0.0.1:${webPort}/`)]);
          if (apiReady.ok && webReady.ok) {ready = true; break;}
        } catch {await sleep(250);}
      }
      if (!ready) throw Error('Isolated API and frontend did not start');
      browser = await chromium.launch({executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true});
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${webPort}/`);
      await page.getByLabel('Email or username').fill('legacy-fixture');
      await page.getByLabel('Password').fill('different-fixture-password');
      await page.getByRole('button', {name: 'Login'}).click();
      await page.getByText('Original database — read-only access. Saving and payments require the verified migration.').waitFor({timeout: 10000});
      await page.getByRole('button', {name: 'Contacts'}).click();
      await page.getByText('Fixture Profile').waitFor({timeout: 10000});
      await page.getByRole('button', {name: 'Inventory'}).click();
      await page.getByText('100').waitFor({timeout: 10000});
      await page.getByRole('button', {name: 'Transactions'}).click();
      await page.getByText('Fixture Profile').waitFor({timeout: 10000});
      if (errors.length) throw Error(`Isolated browser login had errors: ${errors.join('; ')}`);
    } finally {
      await browser?.close();
      apiProcess.kill();
      webProcess.kill();
    }
    if (await original.collection('users').countDocuments({}) !== 1 || await original.collection('cm_v252_users').countDocuments({}) !== 1 || await original.collection('profiles').countDocuments({}) !== 0 || await original.listCollections({name: 'sessions'}).hasNext()) throw Error('Synthetic source was modified by the app');
    await mongoose.disconnect();
    const foundation = client.db('foundation');
    const adminId = new ObjectId();
    await foundation.collection('users').insertOne({_id: adminId, email: 'admin@fixture.invalid', passwordHash: hash, role: 'admin', active: true, departmentIds: [], permissionsVersion: 0});
    await mongoose.connect(`mongodb://127.0.0.1:${port}/foundation?directConnection=true`, {autoCreate: false, autoIndex: false});
    const {BoxUnit, BoxOrder, BoxType, BoxOperation, BoxCustomer, BoxCollection, BoxMove, Bill, BillDraft, BookIssue, BookReturn, Sequence,
      DigitalBook, DigitalBookMovement, DigitalOperation, DigitalCustomer, DigitalPurpose, DigitalReceipt, DigitalHandover, AdminHandover, BookTypeIssueBalance} = await import('../../dist/models.js');
    await foundation.collection('digitalhandovers').dropIndexes().catch(() => {});
    await Promise.all([BoxUnit, BoxOrder, BoxType, BoxOperation, BoxCustomer, BoxCollection, BoxMove, Bill, BillDraft, BookIssue, BookReturn, Sequence,
      DigitalBook, DigitalBookMovement, DigitalOperation, DigitalCustomer, DigitalPurpose, DigitalReceipt, DigitalHandover, AdminHandover, BookTypeIssueBalance].map(model => model.createIndexes()));
    const admin = await request(app).post('/api/v1/auth/login').set('Origin', process.env.WEB_ORIGIN).send({username: 'admin@fixture.invalid', password: 'fixture-password'});
    if (admin.status !== 200) throw Error(`Isolated migrated Admin login failed: HTTP ${admin.status}`);
    const adminCookie = admin.headers['set-cookie']?.[0]?.split(';')[0];
    const adminList = await request(app).get('/api/v1/admin/departments').set('Cookie', adminCookie);
    if (adminList.status !== 200 || adminList.body.departments.length) throw Error('Department was automatically created');
    const created = await request(app).post('/api/v1/admin/departments').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send({name: 'Field Executive', category: 'field-executive'});
    if (created.status !== 201 || !created.body.id) throw Error(`Explicit Department creation failed: HTTP ${created.status}: ${JSON.stringify(created.body)}`);
    const departmentId = created.body.id;
    const renamed = await request(app).patch(`/api/v1/admin/departments/${departmentId}`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send({name: 'Field Operations', version: 0});
    if (renamed.status !== 200 || renamed.body.version !== 1) throw Error(`Department rename failed: HTTP ${renamed.status}`);
    const assigned = await request(app).put(`/api/v1/admin/users/${adminId}/departments`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send({departmentIds: [departmentId], activeDepartmentId: departmentId});
    if (assigned.status !== 200) throw Error(`Department assignment failed: HTTP ${assigned.status}`);
    const configured = await request(app).put(`/api/v1/admin/users/${adminId}/departments/${departmentId}/access`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({grants: [{nodeId: 'contacts.profile', level: 'view', scope: 'ownDepartment'}, {nodeId: 'contacts.profile.create', level: 'full', scope: 'ownDepartment'}]});
    if (configured.status !== 200) throw Error(`User access configuration failed: HTTP ${configured.status}: ${JSON.stringify(configured.body)}`);
    const applicable = await request(app).put(`/api/v1/admin/departments/${departmentId}/applicability/contacts.profile`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({eligibleDepartmentIds: [departmentId]});
    if (applicable.status !== 200) throw Error(`Department applicability configuration failed: HTTP ${applicable.status}`);
    const deniedField = await request(app).post('/api/v1/profiles').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send({name: 'Not Allowed Here', mobile: '122', departmentId});
    if (deniedField.status !== 403 || await foundation.collection('profiles').countDocuments({}) !== 0) throw Error('Part 02 restricted Field Executive Profile creation was not denied');
    const office = await request(app).post('/api/v1/admin/departments').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send({name: 'Office', category: 'office'});
    if (office.status !== 201) throw Error('Second Department was not created by an explicit Admin action');
    const duplicateCategory = await request(app).post('/api/v1/admin/departments').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send({name: 'Another Office', category: 'office'});
    const duplicateName = await request(app).post('/api/v1/admin/departments').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send({name: 'OFFICE', category: 'other'});
    const duplicateOnUpdate = await request(app).patch(`/api/v1/admin/departments/${departmentId}`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({name: 'Field Operations', category: 'office', version: 1});
    if (duplicateCategory.status !== 409 || duplicateCategory.body.code !== 'DEPARTMENT_CATEGORY_EXISTS' || !duplicateCategory.body.message?.includes('Office')
      || duplicateName.status !== 409 || duplicateName.body.code !== 'DEPARTMENT_NAME_EXISTS' || duplicateOnUpdate.status !== 409
      || duplicateOnUpdate.body.code !== 'DEPARTMENT_CATEGORY_EXISTS' || await foundation.collection('departments').countDocuments({}) !== 2)
      throw Error('Duplicate Department name/category did not return an actionable conflict without writing');
    const both = await request(app).put(`/api/v1/admin/users/${adminId}/departments`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({departmentIds: [departmentId, office.body.id], activeDepartmentId: departmentId});
    if (both.status !== 200) throw Error('Multiple Department assignments were not preserved');
    const switched = await request(app).post('/api/v1/auth/active-department').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send({departmentId: office.body.id});
    if (switched.status !== 200) throw Error('Active Department switch failed');
    const officeApplicable = await request(app).put(`/api/v1/admin/departments/${office.body.id}/applicability/contacts.profile`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({eligibleDepartmentIds: [office.body.id]});
    if (officeApplicable.status !== 200) throw Error(`Office applicability configuration failed: HTTP ${officeApplicable.status}`);
    const officeConfigured = await request(app).put(`/api/v1/admin/users/${adminId}/departments/${office.body.id}/access`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({grants: [{nodeId: 'contacts.profile', level: 'view', scope: 'ownDepartment'}, {nodeId: 'contacts.profile.create', level: 'full', scope: 'ownDepartment'}, {nodeId: 'search', level: 'view', scope: 'allApplicable'}]});
    if (officeConfigured.status !== 200) throw Error(`Office access configuration failed: HTTP ${officeConfigured.status}: ${JSON.stringify(officeConfigured.body)}`);
    const officeCreateDenied = await request(app).post('/api/v1/profiles').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send({name: 'Not Allowed In Office', mobile: '123', departmentId: office.body.id});
    if (officeCreateDenied.status !== 403) throw Error(`Office Profile creation should be denied by Part 06: HTTP ${officeCreateDenied.status}: ${JSON.stringify(officeCreateDenied.body)}`);
    const scoped = await request(app).get('/api/v1/profiles').set('Cookie', adminCookie);
    const permissions = await request(app).get('/api/v1/auth/permissions').set('Cookie', adminCookie);
    if (scoped.status !== 403 || !permissions.body.visible?.includes('search') || permissions.body.visible.includes('contacts.people'))
      throw Error(`Office own-profile restrictions were not applied: profiles HTTP ${scoped.status} ${JSON.stringify(scoped.body)}, permissions HTTP ${permissions.status} ${JSON.stringify(permissions.body)}`);
    const denied = await request(app).post('/api/v1/profiles').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send({name: 'Must Not Save', mobile: '321', departmentId});
    if (denied.status !== 403 || await foundation.collection('profiles').countDocuments({}) !== 0) throw Error('Switched Department inherited unauthorized rights');
    const staffInput = {username: 'setup-staff', password: 'sample-staff-password', departmentIds: [departmentId, office.body.id],
      profile: {kind: 'new', name: 'Setup Staff', mobile: '9876543210', departmentId: office.body.id}};
    const provisioned = await request(app).post('/api/v1/admin/users').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send(staffInput);
    if (provisioned.status !== 201 || provisioned.body.activeDepartmentId !== null || provisioned.body.profileId === undefined || JSON.stringify(provisioned.body).includes('password'))
      throw Error(`Admin staff/Profile setup failed: HTTP ${provisioned.status}: ${JSON.stringify(provisioned.body)}`);
    const staffDoc = await foundation.collection('users').findOne({_id: new ObjectId(provisioned.body.id)});
    if (!staffDoc?.passwordHash?.startsWith('$2') || staffDoc.passwordHash === staffInput.password || staffDoc.profileId !== provisioned.body.profileId
      || await foundation.collection('profiles').countDocuments({legacyId: provisioned.body.profileId}) !== 1) throw Error('Provisioning did not persist a hashed login and one linked Profile');
    const {checkPassword, newToken, tokenHash} = await import('../../dist/auth.js');
    if (!await checkPassword('setup-staff', staffInput.password) || await checkPassword('setup-staff', 'incorrect-password')) throw Error('Provisioned username/password could not authenticate');
    const duplicateProfile = await request(app).post('/api/v1/admin/users').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({username: 'duplicate-profile-user', password: 'sample-staff-password', departmentIds: [office.body.id], profile: {kind: 'existing', legacyId: provisioned.body.profileId}});
    if (duplicateProfile.status !== 409 || await foundation.collection('users').countDocuments({username: 'duplicate-profile-user'}) !== 0)
      throw Error('Existing linked Profile was duplicated');
    const existingId = new ObjectId();
    await foundation.collection('profiles').insertOne({_id: existingId, name: 'Existing Person', mobile: '9876543211',
      departmentId: new ObjectId(office.body.id), status: 'Active', advancePaise: 0, version: 0});
    const linked = await request(app).post('/api/v1/admin/users').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({username: 'existing-person', password: 'sample-staff-password', departmentIds: [office.body.id],
        profile: {kind: 'existing', legacyId: String(existingId)}});
    if (linked.status !== 201 || linked.body.profileId !== String(existingId)
      || await foundation.collection('profiles').countDocuments({_id: existingId, legacyId: String(existingId)}) !== 1)
      throw Error(`Existing Profile was not linked without duplication: HTTP ${linked.status}: ${JSON.stringify(linked.body)}`);
    const staffToken = newToken();
    await foundation.collection('sessions').insertOne({tokenHash: tokenHash(staffToken), userId: staffDoc._id, expiresAt: new Date(Date.now() + 3600000)});
    const setupCookie = `cm_session=${staffToken}`;
    const withoutDepartment = await request(app).get('/api/v1/auth/permissions').set('Cookie', setupCookie);
    const unauthorizedProvision = await request(app).post('/api/v1/admin/users').set('Origin', process.env.WEB_ORIGIN).set('Cookie', setupCookie).send(staffInput);
    const chooseDepartment = await request(app).post('/api/v1/auth/active-department').set('Origin', process.env.WEB_ORIGIN).set('Cookie', setupCookie).send({departmentId: office.body.id});
    const selectedUser = await request(app).get('/api/v1/auth/me').set('Cookie', setupCookie);
    if (withoutDepartment.status !== 200 || withoutDepartment.body.visible?.length !== 0 || unauthorizedProvision.status !== 403
      || chooseDepartment.status !== 200 || selectedUser.body.activeDepartmentId !== office.body.id) throw Error('Staff Department selection or Admin-only provisioning failed');
    const back = await request(app).post('/api/v1/auth/active-department').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send({departmentId});
    if (back.status !== 200) throw Error('Original active Department was not restored');
    const feProfileId = new ObjectId();
    await foundation.collection('profiles').insertOne({_id: feProfileId, legacyId: 'FE-1', name: 'Fixture Field', mobile: '555', status: 'Active', advancePaise: 10000, version: 0,
      departmentId: new ObjectId(departmentId), periods: [1], period: 1, salaryGroups: ['G1'], legacyDepartmentLabel: 'Field Executive',
      legacyDataJson: JSON.stringify({subData: {personal: {place: 'Fixture'}, work: {department: 'FIELD EXECUTIVE'}}})});
    await foundation.collection('profiles').insertOne({_id: new ObjectId(), legacyId: 'FE-UNMAPPED', name: 'Fixture Unmapped', mobile: '556', status: 'Active', advancePaise: 0, version: 0,
      periods: [], salaryGroups: [], legacyDepartmentLabel: 'IMSAR ', legacyDataJson: '{}'});
    await foundation.collection('boxcustomers').insertOne({legacyId: 'C-1', profileLegacyId: 'FE-1', profileId: feProfileId, name: 'Fixture Customer', mobile: '777', rawJson: '{}'});
    await foundation.collection('boxmoves').insertOne({legacyId: 'BM-1', profileLegacyId: 'FE-1', profileId: feProfileId, customerLegacyId: null, customerName: '', date: '2026-01-02', action: 'Issue',
      changes: [{type: 'LARGE', condition: 'Fresh', count: 2, from: null}], hasUnitChanges: false, rawJson: '{}'});
    await foundation.collection('boxholdings').insertOne({legacyId: 'BH-1', profileLegacyId: 'FE-1', profileId: feProfileId, type: 'LARGE', condition: 'Fresh', count: 2});
    await foundation.collection('boxcollections').insertMany([
      {legacyId: 'BC-1', profileLegacyId: 'FE-1', profileId: feProfileId, customerLegacyId: 'C-1', date: '2026-01-03', amountStored: 50, amountPaise: 5000,
        collectedByLegacyId: 'FE-1', collectedByName: 'Fixture Field', rawJson: '{}'},
      {legacyId: 'BC-2', profileLegacyId: 'FE-1', profileId: feProfileId, customerLegacyId: 'C-1', date: '2026-01-04', amountStored: 70, amountPaise: 7000,
        collectedByLegacyId: 'FE-2', collectedByName: 'Other Collector', rawJson: '{}'},
    ]);
    await foundation.collection('users').updateOne({_id: adminId}, {$set: {profileId: 'FE-1'}});
    const feAccess = await request(app).put(`/api/v1/admin/users/${adminId}/departments/${departmentId}/access`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({grants: [
        {nodeId: 'contacts.profile', level: 'view', scope: 'ownProfile'},
        {nodeId: 'inventory.boxes', level: 'full', scope: 'ownDepartment'},
        {nodeId: 'transactions.slr', level: 'full', scope: 'allApplicable'},
      ]});
    if (feAccess.status !== 200) throw Error(`Part 02 Field Executive access configuration failed: HTTP ${feAccess.status}: ${JSON.stringify(feAccess.body)}`);
    const boxApplicable = await request(app).put(`/api/v1/admin/departments/${departmentId}/applicability/inventory.boxes`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({eligibleDepartmentIds: [departmentId]});
    if (boxApplicable.status !== 200) throw Error(`Part 02 Box applicability configuration failed: HTTP ${boxApplicable.status}`);
    const sections = await request(app).get('/api/v1/profiles/FE-1/sections').set('Cookie', adminCookie);
    const calendar = await request(app).get('/api/v1/profiles/FE-1/calendar').set('Cookie', adminCookie);
    const attendance = await request(app).get('/api/v1/profiles/FE-1/attendance').set('Cookie', adminCookie);
    if (sections.status !== 200 || !sections.body.sections?.some(section => section.key === 'personal' && section.data.place === 'Fixture')
      || calendar.status !== 200 || !Array.isArray(calendar.body.calendar?.issues)
      || attendance.status !== 200 || !Array.isArray(attendance.body.periods)) throw Error('Part 02 own Profile sections, Calendar or Attendance failed');
    const boxHistory = await request(app).get('/api/v1/boxes/history?profileId=FE-1').set('Cookie', adminCookie);
    if (boxHistory.status !== 200 || boxHistory.body.boxes?.length !== 1 || !String(boxHistory.body.boxes[0].balance).startsWith('2')) throw Error('Part 02 Box History replay failed');
    const invalidBox = await request(app).post('/api/v1/boxes/customer-issue').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send({profileId: 'FE-1'});
    if (invalidBox.status !== 400 || invalidBox.body.code !== 'INVALID_INPUT') throw Error('Part 05 Box mutation validation did not reject an incomplete Issue');
    const tracking = await request(app).get('/api/v1/collections/tracking?profileId=FE-1').set('Cookie', adminCookie);
    const byOthers = await request(app).get('/api/v1/collections/by-others?profileId=FE-1').set('Cookie', adminCookie);
    if (tracking.status !== 200 || tracking.body.rows?.length !== 2 || tracking.body.totalPaise !== 12000
      || byOthers.status !== 200 || byOthers.body.rows?.length !== 1 || byOthers.body.totalPaise !== 7000) throw Error('Part 02 Profile Collection tracking or by-others failed');
    const slrProfiles = await request(app).get('/api/v1/slr/profiles?search=Fixture Field').set('Cookie', adminCookie);
    if (slrProfiles.status !== 200 || !slrProfiles.body.profiles?.some(profile => profile.legacyId === 'FE-1' && profile.eligible)) throw Error('Part 02 SLR Profile search failed');
    const agreement = await request(app).post('/api/v1/slr/agreements').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({profileId: 'FE-1', principalAmount: '1000', installmentAmount: '500', n: 2, t: 'Month', start: '2099-01-15'});
    if (agreement.status !== 201 || agreement.body.agreement?.next !== '2099-03-15') throw Error(`Part 02 SLR agreement creation failed: HTTP ${agreement.status}: ${JSON.stringify(agreement.body)}`);
    const slrAgreementId = agreement.body.agreement.id;
    const slrPaymentBody = {operationId: 'fixture-slr-payment-1', cashAmount: '500', voucherAmount: '0', transferAmount: '0'};
    const slrPayment = await request(app).post(`/api/v1/slr/agreements/${slrAgreementId}/payments`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send(slrPaymentBody);
    if (slrPayment.status !== 201 || slrPayment.body.receipt?.appliedPaise !== 50000 || slrPayment.body.agreement?.remainingPaise !== 50000) throw Error(`Part 02 SLR payment failed: HTTP ${slrPayment.status}: ${JSON.stringify(slrPayment.body)}`);
    const slrReplay = await request(app).post(`/api/v1/slr/agreements/${slrAgreementId}/payments`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send(slrPaymentBody);
    if (slrReplay.status !== 200 || slrReplay.body.receipt?.id !== slrPayment.body.receipt.id) throw Error('Part 02 SLR payment idempotency replay failed');
    const {todayIso, addDays} = await import('../../dist/domain/dates.js');
    const todayPart03 = todayIso();
    const offsetDay = days => addDays(todayPart03, days);
    // Office users, including Admin while operating in Office, have own-Profile
    // restrictions. Test cross-Profile administrative FE workflows from a
    // separately assigned operational Department instead of weakening Office.
    const operations = await request(app).post('/api/v1/admin/departments').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({name: 'Administrative Operations', category: 'other'});
    if (operations.status !== 201) throw Error(`Administrative Operations setup failed: HTTP ${operations.status}`);
    const operationsId = operations.body.id;
    const operationsAssignment = await request(app).put(`/api/v1/admin/users/${adminId}/departments`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({departmentIds: [departmentId, office.body.id, operationsId], activeDepartmentId: office.body.id});
    if (operationsAssignment.status !== 200) throw Error('Administrative Operations assignment failed');
    const officeBookApplicable = await request(app).put(`/api/v1/admin/departments/${operationsId}/applicability/inventory.bookIssues`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({eligibleDepartmentIds: [departmentId, office.body.id]});
    if (officeBookApplicable.status !== 200) throw Error(`Part 03 Book Issue applicability setup failed: HTTP ${officeBookApplicable.status}`);
    const officeProfileApplicable = await request(app).put(`/api/v1/admin/departments/${operationsId}/applicability/contacts.profile`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({eligibleDepartmentIds: [office.body.id, departmentId]});
    if (officeProfileApplicable.status !== 200) throw Error(`Part 03 Profile Period applicability setup failed: HTTP ${officeProfileApplicable.status}`);
    const officeBookAccess = await request(app).put(`/api/v1/admin/users/${adminId}/departments/${operationsId}/access`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({grants: [{nodeId: 'contacts.profile', level: 'full', scope: 'ownDepartment'}, {nodeId: 'contacts.profile.create', level: 'full', scope: 'ownDepartment'},
        {nodeId: 'contacts.profile.period', level: 'full', scope: 'allApplicable'},
        {nodeId: 'contacts.profile.salary', level: 'full', scope: 'allApplicable'},
        {nodeId: 'contacts.profile.commission.general', level: 'full', scope: 'allApplicable'},
        {nodeId: 'contacts.profile.commission.special', level: 'full', scope: 'allApplicable'},
        {nodeId: 'contacts.profile.allowance', level: 'full', scope: 'allApplicable'},
        {nodeId: 'transactions.bills', level: 'full', scope: 'allApplicable'},
        {nodeId: 'search', level: 'view', scope: 'allApplicable'},
        {nodeId: 'inventory.boxes', level: 'full', scope: 'allApplicable'},
        {nodeId: 'inventory.bookIssues', level: 'full', scope: 'allApplicable'}]});
    if (officeBookAccess.status !== 200) throw Error(`Part 03 Book Issue access setup failed: HTTP ${officeBookAccess.status}: ${JSON.stringify(officeBookAccess.body)}`);
    const switchedToOffice = await request(app).post('/api/v1/auth/active-department').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send({departmentId: operationsId});
    if (switchedToOffice.status !== 200) throw Error('Part 03 could not activate the administrative Department');
    await foundation.collection('books').insertMany([
      {legacyId: 'BK-FE-1', profileLegacyId: null, bookNo: 'A1', type: 'MB', status: 'Available', issuedToLegacyId: null, rawJson: JSON.stringify({serial: 'S1', code: 'C1'})},
      {legacyId: 'BK-FE-2', profileLegacyId: null, bookNo: 'A2', type: 'MB', status: 'Available', issuedToLegacyId: null, rawJson: JSON.stringify({serial: 'S2'})},
      {legacyId: 'BK-FE-3', profileLegacyId: null, bookNo: 'A3', type: 'LR', status: 'Available', issuedToLegacyId: null, rawJson: JSON.stringify({serial: 'S3'})},
      {legacyId: 'BK-FE-4', profileLegacyId: null, bookNo: 'A4', type: 'LR', status: 'Available', issuedToLegacyId: null, rawJson: JSON.stringify({serial: 'S4'})},
    ]);
    const part03Search = await request(app).get('/api/v1/book-issues/profiles?search=Fixture Field').set('Cookie', adminCookie);
    if (part03Search.status !== 200 || !part03Search.body.profiles?.some(profile => profile.legacyId === 'FE-1' && profile.applicable && profile.outstandingCount === 0))
      throw Error(`Part 03 Profile search failed: HTTP ${part03Search.status}: ${JSON.stringify(part03Search.body)}`);
    const part03Initial = await request(app).get('/api/v1/book-issues/profiles/FE-1').set('Cookie', adminCookie);
    if (part03Initial.status !== 200 || !part03Initial.body.eligibility?.normalIssueAllowed || part03Initial.body.availableBooks?.length !== 4
      || !part03Initial.body.permissions?.issue || !part03Initial.body.permissions?.urgent || !part03Initial.body.permissions?.return || !part03Initial.body.permissions?.configurePeriods)
      throw Error(`Part 03 initial workbench failed: HTTP ${part03Initial.status}: ${JSON.stringify(part03Initial.body)}`);
    const periods12 = await request(app).put('/api/v1/profiles/FE-1/periods').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send({periods: [1, 2]});
    if (periods12.status !== 200 || !periods12.body.changed || periods12.body.period !== 1 || periods12.body.previousPeriods?.[0] !== 1)
      throw Error(`Part 03 Period configuration failed: HTTP ${periods12.status}: ${JSON.stringify(periods12.body)}`);
    const issue1 = await request(app).post('/api/v1/book-issues').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-part03-issue-1', profileId: 'FE-1', issueDate: todayPart03, books: [{bookLegacyId: 'BK-FE-1'}, {bookLegacyId: 'BK-FE-2', requestedGroup: 'G2'}]});
    if (issue1.status !== 201 || issue1.body.issue?.books?.length !== 2) throw Error(`Part 03 normal Book Issue failed: HTTP ${issue1.status}: ${JSON.stringify(issue1.body)}`);
    const itemBK1 = issue1.body.issue.books.find(book => book.bookLegacyId === 'BK-FE-1');
    const itemBK2 = issue1.body.issue.books.find(book => book.bookLegacyId === 'BK-FE-2');
    if (itemBK1?.group !== 'G1' || itemBK1?.period !== 1 || itemBK1?.deadlineDate !== offsetDay(40) || itemBK1?.periodSource !== 'saved'
      || itemBK2?.group !== 'G2' || itemBK2?.period !== 2 || itemBK2?.deadlineDate !== offsetDay(70))
      throw Error('Part 03 Issue snapshots did not preserve Group, Period and 40/70-day deadlines');
    const blockedNormal = await request(app).post('/api/v1/book-issues').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-part03-blocked', profileId: 'FE-1', issueDate: todayPart03, books: [{bookLegacyId: 'BK-FE-3', requestedGroup: 'G2'}]});
    if (blockedNormal.status !== 409 || blockedNormal.body.code !== 'OUTSTANDING_BOOKS' || await foundation.collection('books').findOne({legacyId: 'BK-FE-3'}).then(book => book.status) !== 'Available')
      throw Error(`Part 03 complete-return block failed: HTTP ${blockedNormal.status}: ${JSON.stringify(blockedNormal.body)}`);
    const periods2 = await request(app).put('/api/v1/profiles/FE-1/periods').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send({periods: [2]});
    if (periods2.status !== 200 || periods2.body.period !== 2) throw Error('Part 03 Period Two-only configuration failed');
    const afterPeriodChange = await request(app).get('/api/v1/book-issues/profiles/FE-1').set('Cookie', adminCookie);
    const preservedBK1 = afterPeriodChange.body.issues?.find(issue => issue.id === issue1.body.issue.id)?.items?.find(item => item.bookLegacyId === 'BK-FE-1');
    if (preservedBK1?.period !== 1 || preservedBK1?.deadlineDate !== offsetDay(40) || preservedBK1?.group !== 'G1')
      throw Error('Part 03 Period change retroactively changed a historical Issue snapshot');
    const periodsBack = await request(app).put('/api/v1/profiles/FE-1/periods').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send({periods: [1, 2]});
    if (periodsBack.status !== 200 || !periodsBack.body.changed) throw Error('Part 03 restoring both Periods failed');
    const pendingReturn = await request(app).post('/api/v1/book-returns').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-part03-return-pending', profileId: 'FE-1', issueId: issue1.body.issue.id, itemKeys: [itemBK1.itemKey], date: todayPart03,
        pending: true, billNo: 'PB-1', billDate: todayPart03});
    if (pendingReturn.status !== 201 || pendingReturn.body.bookReturn?.status !== 'Pending' || await foundation.collection('books').findOne({legacyId: 'BK-FE-1'}).then(book => book.status) !== 'Issued')
      throw Error(`Part 03 Pending Return failed to preserve stock: HTTP ${pendingReturn.status}: ${JSON.stringify(pendingReturn.body)}`);
    const pendingList = await request(app).get('/api/v1/book-returns/pending?profileId=FE-1').set('Cookie', adminCookie);
    if (pendingList.status !== 200 || pendingList.body.pendingBills?.length !== 1 || pendingList.body.pendingBills[0]?.billNo !== 'PB-1')
      throw Error('Part 03 Pending Bill retrieval failed');
    const stillBlocked = await request(app).get('/api/v1/book-issues/profiles/FE-1').set('Cookie', adminCookie);
    if (stillBlocked.body.eligibility?.normalIssueAllowed || stillBlocked.body.pendingReturns?.length !== 1)
      throw Error('Part 03 Pending Return incorrectly restored Issue eligibility');
    const completedPending = await request(app).post(`/api/v1/book-returns/${pendingReturn.body.bookReturn.id}/complete`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-part03-complete-1', completionDate: todayPart03});
    if (completedPending.status !== 200 || completedPending.body.bookReturn?.status !== 'Completed' || await foundation.collection('books').findOne({legacyId: 'BK-FE-1'}).then(book => book.status) !== 'Available')
      throw Error(`Part 03 Pending Bill completion failed: HTTP ${completedPending.status}: ${JSON.stringify(completedPending.body)}`);
    const partialState = await request(app).get('/api/v1/book-issues/profiles/FE-1').set('Cookie', adminCookie);
    const partialIssue = partialState.body.issues?.find(issue => issue.id === issue1.body.issue.id);
    if (partialIssue?.status !== 'Partial' || partialState.body.eligibility?.normalIssueAllowed || partialState.body.eligibility?.outstandingCount !== 1)
      throw Error('Part 03 partial Return did not preserve Partial status and outstanding eligibility block');
    const pendingCompletedBill = await foundation.collection('bills').findOne({billNo: 'PB-1'});
    if (pendingCompletedBill?.status !== 'Completed' || pendingCompletedBill?.date !== todayPart03 || pendingCompletedBill?.completionDate !== todayPart03)
      throw Error('Part 03 Pending Bill completion date was not applied to the Bill');
    const fullReturn = await request(app).post('/api/v1/book-returns').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-part03-return-full', profileId: 'FE-1', issueId: issue1.body.issue.id, itemKeys: [itemBK2.itemKey], date: todayPart03, pending: false, billNo: 'RET-2'});
    if (fullReturn.status !== 201 || fullReturn.body.bookReturn?.status !== 'Completed') throw Error(`Part 03 final full Return failed: HTTP ${fullReturn.status}: ${JSON.stringify(fullReturn.body)}`);
    const restored = await request(app).get('/api/v1/book-issues/profiles/FE-1').set('Cookie', adminCookie);
    if (!restored.body.eligibility?.normalIssueAllowed || restored.body.eligibility?.outstandingCount !== 0 || restored.body.issues?.find(issue => issue.id === issue1.body.issue.id)?.status !== 'Returned')
      throw Error('Part 03 complete Return did not restore normal Book Issue eligibility');
    const overdueIssue = await request(app).post('/api/v1/book-issues').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-part03-issue-overdue', profileId: 'FE-1', issueDate: offsetDay(-50), books: [{bookLegacyId: 'BK-FE-1', requestedGroup: 'G1'}]});
    if (overdueIssue.status !== 201 || overdueIssue.body.issue?.books?.[0]?.deadlineDate !== offsetDay(-10)) throw Error(`Part 03 overdue fixture Issue failed: HTTP ${overdueIssue.status}: ${JSON.stringify(overdueIssue.body)}`);
    const overdueItem = overdueIssue.body.issue.books[0];
    const overdueReturn = await request(app).post('/api/v1/book-returns').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-part03-return-overdue', profileId: 'FE-1', issueId: overdueIssue.body.issue.id, itemKeys: [overdueItem.itemKey], date: todayPart03, pending: false});
    if (overdueReturn.status !== 201) throw Error(`Part 03 overdue Return failed: HTTP ${overdueReturn.status}: ${JSON.stringify(overdueReturn.body)}`);
    const overdueStateView = await request(app).get('/api/v1/book-issues/profiles/FE-1').set('Cookie', adminCookie);
    const overdueItemView = overdueStateView.body.issues?.find(issue => issue.id === overdueIssue.body.issue.id)?.items?.[0];
    if (overdueItemView?.overdueReturned !== true || overdueItemView?.overdueState !== 'overdue' || !overdueStateView.body.eligibility?.normalIssueAllowed)
      throw Error('Part 03 overdue returned book status was not preserved');
    const authUrgent = await request(app).post('/api/v1/book-issues/urgent/authorize').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send({profileId: 'FE-1'});
    if (authUrgent.status !== 201 || !authUrgent.body.authorization?.id) throw Error(`Part 03 Urgent authorization failed: HTTP ${authUrgent.status}: ${JSON.stringify(authUrgent.body)}`);
    const authUrgentReplay = await request(app).post('/api/v1/book-issues/urgent/authorize').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send({profileId: 'FE-1'});
    if (authUrgentReplay.status !== 200 || authUrgentReplay.body.authorization?.id !== authUrgent.body.authorization.id || !authUrgentReplay.body.existing)
      throw Error('Part 03 one-Urgent-authorization-per-day replay failed');
    const urgentIssue = await request(app).post('/api/v1/book-issues/urgent').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-part03-urgent', profileId: 'FE-1', issueDate: todayPart03, books: [{bookLegacyId: 'BK-FE-3', requestedGroup: 'G2'}], urgentReason: 'Fixture urgent exception'});
    if (urgentIssue.status !== 201 || urgentIssue.body.issue?.issueKind !== 'Urgent' || urgentIssue.body.issue?.urgentReason !== 'Fixture urgent exception'
      || urgentIssue.body.issue?.books?.[0]?.deadlineDate !== offsetDay(70))
      throw Error(`Part 03 Urgent Issue failed: HTTP ${urgentIssue.status}: ${JSON.stringify(urgentIssue.body)}`);
    const urgentView = await request(app).get('/api/v1/book-issues/profiles/FE-1').set('Cookie', adminCookie);
    if (!urgentView.body.urgent?.usedAt || urgentView.body.urgent?.usedByIssueId !== urgentIssue.body.issue.id || urgentView.body.eligibility?.normalIssueAllowed)
      throw Error('Part 03 Urgent authorization consumption or outstanding check failed');
    const urgentReuse = await request(app).post('/api/v1/book-issues/urgent').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-part03-urgent-reuse', profileId: 'FE-1', issueDate: todayPart03, books: [{bookLegacyId: 'BK-FE-4', requestedGroup: 'G2'}], urgentReason: 'Must not reuse'});
    if (urgentReuse.status !== 409 || urgentReuse.body.code !== 'URGENT_NOT_AUTHORIZED') throw Error(`Part 03 Urgent reuse was not denied: HTTP ${urgentReuse.status}: ${JSON.stringify(urgentReuse.body)}`);
    const urgentReturn = await request(app).post('/api/v1/book-returns').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-part03-return-urgent', profileId: 'FE-1', issueId: urgentIssue.body.issue.id,
        itemKeys: [urgentIssue.body.issue.books[0].itemKey], date: todayPart03, pending: false});
    if (urgentReturn.status !== 201) throw Error(`Part 03 Urgent book Return failed: HTTP ${urgentReturn.status}: ${JSON.stringify(urgentReturn.body)}`);
    const part03PeriodHistory = await request(app).get('/api/v1/profiles/FE-1/period-history').set('Cookie', adminCookie);
    if (part03PeriodHistory.status !== 200 || part03PeriodHistory.body.history?.length !== 3) throw Error('Part 03 Period history was not preserved');
    const finalPart03 = await request(app).get('/api/v1/book-issues/profiles/FE-1').set('Cookie', adminCookie);
    if (!finalPart03.body.eligibility?.normalIssueAllowed || finalPart03.body.issues?.length !== 3 || finalPart03.body.returns?.length !== 4
      || await foundation.collection('books').findOne({legacyId: 'BK-FE-3'}).then(book => book.status) !== 'Available'
      || await foundation.collection('bookissues').countDocuments({}) !== 3 || await foundation.collection('bookreturns').countDocuments({status: 'Completed'}) !== 4)
      throw Error('Part 03 final invariants for Issues, Returns, stock and eligibility failed');
    const mapped = await request(app).put('/api/v1/admin/department-label-mappings').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send({label: 'IMSAR ', departmentId: office.body.id});
    if (mapped.status !== 200 || mapped.body.updatedProfiles !== 1) throw Error(`Part 02 exact Department label mapping failed: HTTP ${mapped.status}: ${JSON.stringify(mapped.body)}`);
    const unmapped = await request(app).delete('/api/v1/admin/department-label-mappings').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send({label: 'IMSAR '});
    if (unmapped.status !== 200 || unmapped.body.mapped !== false) throw Error('Part 02 exact Department label unmap failed');
    const history = await request(app).get('/api/v1/admin/history').set('Cookie', adminCookie);
    const record = await foundation.collection('departments').findOne({_id: new ObjectId(departmentId)});
    if (!record?.previousNames?.some(item => item.name === 'Field Executive') || history.body.length < 4) throw Error('Department name and administrative history were not preserved');
    const billApplicability = await request(app).put(`/api/v1/admin/departments/${operationsId}/applicability/transactions.bills`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({eligibleDepartmentIds: [departmentId]});
    if (billApplicability.status !== 200) throw Error(`Part 04 Bill applicability setup failed: HTTP ${billApplicability.status}: ${JSON.stringify(billApplicability.body)}`);
    const fieldBillId = new ObjectId();
    const fieldBillItem = urgentIssue.body.issue.books[0];
    await foundation.collection('bills').insertOne({
      _id: fieldBillId, legacyId: 'BL-FE-1', profileLegacyId: 'FE-1', profileId: feProfileId, billNo: 'FB-1',
      date: todayPart03, dateIso: todayPart03, billType: 'Field', status: 'Completed', completionDate: todayPart03,
      archived: false, periods: [2], lines: [], rawJson: JSON.stringify({
        id: 'BL-FE-1', billType: 'Field', billNo: 'FB-1', date: todayPart03, status: 'Completed', profileId: 'FE-1',
        profileName: 'Fixture Field', periods: [2], items: [{itemKey: fieldBillItem.itemKey, bookLegacyId: 'BK-FE-3', number: 'A3',
          group: 'G2', period: 2, issueDate: todayPart03, deadlineDate: offsetDay(70), amount: 1000}],
      }),
    });
    const initialConfig = await request(app).get('/api/v1/profiles/FE-1/finance-config').set('Cookie', adminCookie);
    if (initialConfig.status !== 200 || !initialConfig.body.permissions?.editGeneralCommission || !initialConfig.body.permissions?.editAllowance
      || initialConfig.body.activeGroups?.join(',') !== 'G1,G2')
      throw Error(`Part 04 finance configuration view failed: HTTP ${initialConfig.status}: ${JSON.stringify(initialConfig.body)}`);
    const savedConfig = await request(app).put('/api/v1/profiles/FE-1/finance-config').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-part04-config-1', generalCommissionTwo: '10', generalAllowanceTwo: '5',
        specialCommissions: [{name: 'Fixture Special', group: 'G2', percent: '2.5', specialId: 'SC_FIXTURE'}]});
    if (savedConfig.status !== 200 || !savedConfig.body.changed || savedConfig.body.config?.percentages?.generalCommissionTwo !== '10'
      || savedConfig.body.config?.percentages?.generalAllowanceTwo !== '5'
      || savedConfig.body.config?.config?.specialCommissions?.[0]?.specialId !== 'SC_FIXTURE')
      throw Error(`Part 04 finance configuration save failed: HTTP ${savedConfig.status}: ${JSON.stringify(savedConfig.body)}`);
    const savedThresholds = await request(app).put('/api/v1/finance/thresholds').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-part04-thresholds-1', c1Paise: 2000000, c2Paise: 1500000, c3Paise: 1000000, c4Paise: 500000, c5Paise: 100000});
    if (savedThresholds.status !== 200 || savedThresholds.body.thresholds?.version !== 1 || savedThresholds.body.thresholds?.thresholds?.c5Paise !== 100000)
      throw Error(`Part 04 threshold save failed: HTTP ${savedThresholds.status}: ${JSON.stringify(savedThresholds.body)}`);
    const part04Workbench = await request(app).get('/api/v1/profiles/FE-1/finance-workbench').set('Cookie', adminCookie);
    if (part04Workbench.status !== 200 || !part04Workbench.body.permissions?.process || !part04Workbench.body.permissions?.configureThresholds
      || !part04Workbench.body.bills?.some(bill => bill.id === String(fieldBillId)))
      throw Error(`Part 04 workbench failed: HTTP ${part04Workbench.status}: ${JSON.stringify(part04Workbench.body)}`);
    const calculatedBill = await request(app).post(`/api/v1/field-bills/${fieldBillId}/calculate?profileId=FE-1`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({manualCashReceiptPaise: 50000});
    if (calculatedBill.status !== 200 || calculatedBill.body.calculation?.commissionPaise !== 10000
      || calculatedBill.body.calculation?.totalCollectionPaise !== 100000 || calculatedBill.body.calculation?.newDebtPaise !== 30000
      || calculatedBill.body.calculation?.totalDebtWithheldPaise !== 4500)
      throw Error(`Part 04 Field Bill calculation failed: HTTP ${calculatedBill.status}: ${JSON.stringify(calculatedBill.body)}`);
    const completedBill = await request(app).post(`/api/v1/field-bills/${fieldBillId}/complete?profileId=FE-1`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-part04-complete-1', manualCashReceiptPaise: 50000});
    if (completedBill.status !== 201 || !completedBill.body.created || completedBill.body.financial?.status !== 'Completed'
      || completedBill.body.financial?.calculation?.closingBalancePaise !== 30000)
      throw Error(`Part 04 Field Bill completion failed: HTTP ${completedBill.status}: ${JSON.stringify(completedBill.body)}`);
    const completedBillReplay = await request(app).post(`/api/v1/field-bills/${fieldBillId}/complete?profileId=FE-1`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-part04-complete-1', manualCashReceiptPaise: 50000});
    if (completedBillReplay.status !== 200 || completedBillReplay.body.created || completedBillReplay.body.financial?.id !== completedBill.body.financial?.id)
      throw Error('Part 04 Field Bill completion idempotency replay failed');
    const revisedBill = await request(app).post(`/api/v1/field-bills/${fieldBillId}/revise?profileId=FE-1`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-part04-revise-1', billDate: offsetDay(1), manualCashReceiptPaise: 50000});
    if (revisedBill.status !== 200 || !revisedBill.body.changed || revisedBill.body.financial?.versionCount !== 2
      || revisedBill.body.financial?.billDate !== offsetDay(1))
      throw Error(`Part 04 authorized Bill Date revision failed: HTTP ${revisedBill.status}: ${JSON.stringify(revisedBill.body)}`);
    const badLetter = await request(app).post('/api/v1/profiles/FE-1/permission-letters').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-part04-letter-bad', fileName: 'fixture.pdf', mimeType: 'application/pdf', contentBase64: Buffer.from('not-a-pdf').toString('base64')});
    if (badLetter.status !== 400 || badLetter.body.code !== 'ATTACHMENT_TYPE_MISMATCH') throw Error(`Part 04 Permission Letter magic-byte check failed: HTTP ${badLetter.status}: ${JSON.stringify(badLetter.body)}`);
    const letterBytes = Buffer.from('%PDF-1.4 fixture permission letter');
    const attachedLetter = await request(app).post('/api/v1/profiles/FE-1/permission-letters').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-part04-letter-1', fileName: 'fixture.pdf', mimeType: 'application/pdf', contentBase64: letterBytes.toString('base64'), note: 'Fixture debt permission'});
    if (attachedLetter.status !== 201 || !attachedLetter.body.created || attachedLetter.body.permissionLetter?.status !== 'Attached'
      || attachedLetter.body.permissionLetter?.attachment?.sizeBytes !== letterBytes.length)
      throw Error(`Part 04 Permission Letter attachment failed: HTTP ${attachedLetter.status}: ${JSON.stringify(attachedLetter.body)}`);
    const letterId = attachedLetter.body.permissionLetter.id;
    const letterAttachment = await request(app).get(`/api/v1/permission-letters/${letterId}/attachment`).set('Cookie', adminCookie);
    if (letterAttachment.status !== 200 || letterAttachment.body.contentBase64 !== letterBytes.toString('base64'))
      throw Error('Part 04 Permission Letter attachment retrieval failed');
    const doneLetter = await request(app).post(`/api/v1/permission-letters/${letterId}/done`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send({});
    if (doneLetter.status !== 200 || !doneLetter.body.changed || doneLetter.body.permissionLetter?.status !== 'Done')
      throw Error(`Part 04 Permission Letter Done failed: HTTP ${doneLetter.status}: ${JSON.stringify(doneLetter.body)}`);
    const financeReport = await request(app).get('/api/v1/finance/reports?search=Fixture Field').set('Cookie', adminCookie);
    if (financeReport.status !== 200 || !financeReport.body.financials?.some(entry => entry.billLegacyId === 'BL-FE-1')
      || !financeReport.body.permissionLetters?.some(entry => entry.id === letterId && entry.status === 'Done')
      || !financeReport.body.categories?.some(entry => entry.financialId === completedBill.body.financial?.id))
      throw Error(`Part 04 finance report failed: HTTP ${financeReport.status}: ${JSON.stringify(financeReport.body)}`);
    const firstNormal = await request(app).post('/api/v1/book-issues').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-part04-first-normal', profileId: 'FE-1', issueDate: todayPart03, books: [{bookLegacyId: 'BK-FE-1', requestedGroup: 'G1'}]});
    if (firstNormal.status !== 201) throw Error(`Part 04 outstanding fixture Issue failed: HTTP ${firstNormal.status}: ${JSON.stringify(firstNormal.body)}`);
    const bypassView = await request(app).get('/api/v1/book-issues/profiles/FE-1').set('Cookie', adminCookie);
    if (bypassView.status !== 200 || !bypassView.body.eligibility?.normalIssueAllowed || bypassView.body.eligibility?.code !== 'PERMISSION_LETTER'
      || bypassView.body.eligibility?.permissionLetterId !== letterId) throw Error('Part 04 confirmed Permission Letter did not expose one-use Issue eligibility');
    const failedBypass = await request(app).post('/api/v1/book-issues').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-part04-failed-bypass', profileId: 'FE-1', issueDate: todayPart03, books: [{bookLegacyId: 'BK-FE-1', requestedGroup: 'G1'}]});
    const letterAfterFailedIssue = await foundation.collection('permissionletters').findOne({_id: new ObjectId(letterId)});
    if (failedBypass.status !== 409 || failedBypass.body.code !== 'BOOK_NOT_AVAILABLE' || letterAfterFailedIssue?.status !== 'Done' || letterAfterFailedIssue?.usedAt)
      throw Error('Part 04 failed Normal Issue consumed the Permission Letter or changed the physical book');
    const bypassBody = {operationId: 'fixture-part04-letter-bypass', profileId: 'FE-1', issueDate: todayPart03, books: [{bookLegacyId: 'BK-FE-2', requestedGroup: 'G2'}]};
    const bypassIssue = await request(app).post('/api/v1/book-issues').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send(bypassBody);
    if (bypassIssue.status !== 201 || !bypassIssue.body.issue?.id) throw Error(`Part 04 Permission Letter Issue bypass failed: HTTP ${bypassIssue.status}: ${JSON.stringify(bypassIssue.body)}`);
    const letterAfterIssue = await foundation.collection('permissionletters').findOne({_id: new ObjectId(letterId)});
    if (letterAfterIssue?.status !== 'Used' || !letterAfterIssue?.usedAt || String(letterAfterIssue.usedByIssueId) !== bypassIssue.body.issue.id)
      throw Error('Part 04 successful Normal Issue did not consume the Permission Letter once');
    const replayBypass = await request(app).post('/api/v1/book-issues').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send(bypassBody);
    if (replayBypass.status !== 200 || replayBypass.body.issue?.id !== bypassIssue.body.issue.id) throw Error('Part 04 successful Permission Letter Issue did not replay idempotently');
    const blockedAfterUse = await request(app).post('/api/v1/book-issues').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-part04-letter-reused', profileId: 'FE-1', issueDate: todayPart03, books: [{bookLegacyId: 'BK-FE-4', requestedGroup: 'G2'}]});
    if (blockedAfterUse.status !== 409 || blockedAfterUse.body.code !== 'OUTSTANDING_BOOKS') throw Error('Part 04 used Permission Letter bypassed another outstanding-book block');
    const usedLetterReport = await request(app).get('/api/v1/finance/reports?search=Fixture Field').set('Cookie', adminCookie);
    if (!usedLetterReport.body.permissionLetters?.some(entry => entry.id === letterId && entry.status === 'Used')) throw Error('Part 04 consumed Permission Letter was missing from Reports');
    // Part 05 runs only against this synthetic, independent replica set.
    const boxTemplate = await request(app).put('/api/v1/admin/access-templates/office').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({grants: [{nodeId: 'inventory.boxes', level: 'full', scope: 'allApplicable'}]});
    const boxApplicability = await request(app).put(`/api/v1/admin/departments/${operationsId}/applicability/inventory.boxes`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({eligibleDepartmentIds: [departmentId, office.body.id]});
    if (boxTemplate.status !== 200 || boxApplicability.status !== 200) throw Error('Part 05 Office Box access/applicability setup failed');
    const secondProfileId = new ObjectId();
    await foundation.collection('profiles').insertOne({_id: secondProfileId, legacyId: 'FE-2', name: 'Second Field', mobile: '987', status: 'Active',
      departmentId: new ObjectId(departmentId), advancePaise: 0, version: 0, periods: [], salaryGroups: [], legacyDataJson: '{}'});
    const boxPost = (path, body) => request(app).post(`/api/v1${path}`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send(body);
    const type = await boxPost('/boxes/types', {operationId: 'fixture-box-type-create-1', name: 'SMALL', startingSerial: 'S1'});
    if (type.status !== 201 || type.body.serialPrefix !== 'S') throw Error(`Part 05 Box Type creation failed: HTTP ${type.status}: ${JSON.stringify(type.body)}`);
    const newCustomerInput = {operationId: 'fixture-box-customer-create-1', profileId: 'FE-1', name: 'New Customer', mobile: '888', address: 'New Street', landmark: 'Near Library'};
    const createdCustomer = await boxPost('/boxes/customers', newCustomerInput);
    const customerReplay = await boxPost('/boxes/customers', newCustomerInput);
    const duplicateCustomer = await boxPost('/boxes/customers', {...newCustomerInput, operationId: 'fixture-box-customer-duplicate'});
    if (createdCustomer.status !== 201 || customerReplay.status !== 200 || customerReplay.body.legacyId !== createdCustomer.body.legacyId
      || duplicateCustomer.status !== 409 || duplicateCustomer.body.code !== 'CUSTOMER_EXISTS'
      || await foundation.collection('boxcustomers').countDocuments({legacyId: createdCustomer.body.legacyId}) !== 1)
      throw Error(`Part 05 Customer creation/replay/duplicate failed: HTTP ${createdCustomer.status}/${customerReplay.status}/${duplicateCustomer.status}`);
    const orderInput = {operationId: 'fixture-box-order-create-1', date: todayPart03, vendor: 'Synthetic Vendor', items: [{type: 'SMALL', count: 3, rate: '10.50'}]};
    const boxOrder = await boxPost('/boxes/orders', orderInput);
    if (boxOrder.status !== 201 || boxOrder.body.items?.[0]?.serialEnd !== 3) throw Error(`Part 05 Box Order failed: HTTP ${boxOrder.status}: ${JSON.stringify(boxOrder.body)}`);
    if (await foundation.collection('boxunits').countDocuments({}) !== 0) throw Error('Pending Box Order created physical stock');
    const noSerialType = await boxPost('/boxes/types', {operationId: 'fixture-box-type-no-serial', name: 'MEDIUM'});
    const serialSetup = await request(app).patch('/api/v1/boxes/types/MEDIUM/serial').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-box-serial-setup', startingSerial: 'M10'});
    if (noSerialType.status !== 201 || serialSetup.status !== 201 || serialSetup.body.nextSerial !== 10)
      throw Error(`Part 05 existing Type serial configuration failed: HTTP ${noSerialType.status}/${serialSetup.status}`);
    const cancellable = await boxPost('/boxes/orders', {operationId: 'fixture-box-order-cancel-create', date: todayPart03, vendor: 'Synthetic Vendor', items: [{type: 'SMALL', count: 1, rate: '10'}]});
    const editedOrder = await request(app).patch(`/api/v1/boxes/orders/${cancellable.body.id}`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-box-order-cancel-edit', date: todayPart03, vendor: 'Revised Vendor', items: [{type: 'SMALL', count: 1, rate: '11'}], version: 0});
    const cancelledOrder = await request(app).delete(`/api/v1/boxes/orders/${cancellable.body.id}`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-box-order-cancel', version: 1});
    const rejectedCancelled = await boxPost(`/boxes/orders/${cancellable.body.id}/receive`, {operationId: 'fixture-box-order-cancel-receive', date: todayPart03});
    if (cancellable.status !== 201 || editedOrder.status !== 200 || cancelledOrder.status !== 201 || cancelledOrder.body.status !== 'Cancelled'
      || rejectedCancelled.status !== 409 || rejectedCancelled.body.code !== 'ORDER_CLOSED'
      || await foundation.collection('boxorders').countDocuments({_id: new ObjectId(cancellable.body.id), 'editHistory.1.kind': 'Cancelled'}) !== 1)
      throw Error(`Part 05 pending Order edit/cancel history failed: HTTP ${cancellable.status}/${editedOrder.status}/${cancelledOrder.status}/${rejectedCancelled.status}`);
    const receivedOrder = await boxPost(`/boxes/orders/${boxOrder.body.id}/receive`, {operationId: 'fixture-box-receive-1', date: todayPart03});
    const receivedReplay = await boxPost(`/boxes/orders/${boxOrder.body.id}/receive`, {operationId: 'fixture-box-receive-1', date: todayPart03});
    if (receivedOrder.status !== 201 || receivedOrder.body.unitsCreated !== 3 || receivedReplay.status !== 200
      || await foundation.collection('boxunits').countDocuments({}) !== 3) throw Error(`Part 05 order receive/replay failed: HTTP ${receivedOrder.status}: ${JSON.stringify(receivedOrder.body)}`);
    const stockList = await request(app).get('/api/v1/boxes/units?purpose=profileIssue&location=stock').set('Cookie', adminCookie);
    if (stockList.status !== 200 || stockList.body.units?.length !== 3 || !stockList.body.units.every(unit => unit.serial.startsWith('S')))
      throw Error(`Part 05 administrative stock list failed: HTTP ${stockList.status}: ${JSON.stringify(stockList.body)}`);
    const [unit1, unit2] = stockList.body.units.map(unit => unit.legacyId);
    const adminIssueInput = {operationId: 'fixture-box-admin-issue-1', profileId: 'FE-1', unitIds: [unit1, unit2], date: todayPart03};
    const adminIssue = await boxPost('/boxes/profile-issue', adminIssueInput);
    const adminIssueReplay = await boxPost('/boxes/profile-issue', adminIssueInput);
    if (adminIssue.status !== 201 || adminIssueReplay.status !== 200 || await foundation.collection('boxunits').countDocuments({location: 'profile', profileLegacyId: 'FE-1'}) !== 2)
      throw Error(`Part 05 Admin Profile Issue/replay failed: HTTP ${adminIssue.status}: ${JSON.stringify(adminIssue.body)}`);
    const duplicateAdminIssue = await boxPost('/boxes/profile-issue', {...adminIssueInput, operationId: 'fixture-box-admin-issue-duplicate'});
    if (duplicateAdminIssue.status !== 409 || duplicateAdminIssue.body.code !== 'BOX_NOT_AVAILABLE') throw Error('Part 05 duplicate administrative stock movement was accepted');
    // FE-1 still has outstanding Physical Books from Part 04; Boxes remain independent.
    const customerIssue = await boxPost('/boxes/customer-issue', {operationId: 'fixture-box-customer-issue-1', profileId: 'FE-1', customerId: 'C-1', unitIds: [unit1], date: todayPart03});
    if (customerIssue.status !== 201 || await foundation.collection('boxunits').countDocuments({location: 'customer', customerLegacyId: 'C-1'}) !== 1)
      throw Error(`Part 05 Customer Box Issue or Book independence failed: HTTP ${customerIssue.status}: ${JSON.stringify(customerIssue.body)}`);
    const wrongCustomer = await boxPost('/boxes/customer-return', {operationId: 'fixture-box-wrong-return-1', profileId: 'FE-2', customerId: 'C-NOT-FOUND', unitIds: [unit1], condition: 'Used'});
    if (wrongCustomer.status !== 404 || wrongCustomer.body.code !== 'CUSTOMER_NOT_FOUND') throw Error(`Part 05 incorrect Customer Return was accepted: HTTP ${wrongCustomer.status}: ${JSON.stringify(wrongCustomer.body)}`);
    const crossReturn = await boxPost('/boxes/customer-return', {operationId: 'fixture-box-cross-return-1', profileId: 'FE-2', customerId: 'C-1', unitIds: [unit1], condition: 'Used', date: todayPart03});
    if (crossReturn.status !== 201 || await foundation.collection('boxunits').countDocuments({location: 'profile', profileLegacyId: 'FE-2', condition: 'Used'}) !== 1)
      throw Error(`Part 05 cross-Profile Customer Return failed: HTTP ${crossReturn.status}: ${JSON.stringify(crossReturn.body)}`);
    const reissue = await boxPost('/boxes/customer-issue', {operationId: 'fixture-box-reissue-1', profileId: 'FE-2', customerId: 'C-1', unitIds: [unit1], date: todayPart03});
    if (reissue.status !== 201 || await foundation.collection('boxunits').countDocuments({location: 'customer', customerLegacyId: 'C-1'}) !== 1)
      throw Error(`Part 05 Box reissue failed: HTTP ${reissue.status}: ${JSON.stringify(reissue.body)}`);
    const pendingLost = await boxPost('/boxes/customer-return', {operationId: 'fixture-box-lost-1', profileId: 'FE-2', customerId: 'C-1', unitIds: [unit1], condition: 'Lost', date: todayPart03});
    const noReason = await boxPost('/boxes/profile-return', {operationId: 'fixture-box-no-lost-reason-1', profileId: 'FE-2', unitIds: [unit1], condition: 'Lost', date: todayPart03});
    if (pendingLost.status !== 201 || noReason.status !== 400 || noReason.body.code !== 'LOST_REASON_REQUIRED')
      throw Error(`Part 05 pending Lost/required reason failed: HTTP ${pendingLost.status}/${noReason.status}`);
    const lostClosed = await boxPost('/boxes/profile-return', {operationId: 'fixture-box-lost-close-1', profileId: 'FE-2', unitIds: [unit1], condition: 'Lost', reason: 'Synthetic lost report', date: todayPart03});
    if (lostClosed.status !== 201 || await foundation.collection('boxunits').countDocuments({location: 'lost', lostReturned: true, lostReason: 'Synthetic lost report'}) !== 1)
      throw Error(`Part 05 Lost Returned closure failed: HTTP ${lostClosed.status}: ${JSON.stringify(lostClosed.body)}`);
    const adminReturn = await boxPost('/boxes/profile-return', {operationId: 'fixture-box-admin-return-1', profileId: 'FE-1', unitIds: [unit2], condition: 'Damaged', date: todayPart03});
    if (adminReturn.status !== 201 || await foundation.collection('boxunits').countDocuments({location: 'stock', condition: 'Damaged'}) !== 1)
      throw Error(`Part 05 Admin Box Return failed: HTTP ${adminReturn.status}: ${JSON.stringify(adminReturn.body)}`);
    const collectedInput = {operationId: 'fixture-box-cross-collection-1', profileId: 'FE-2', customerId: 'C-1', amount: '12.34'};
    const collected = await boxPost('/boxes/collections', collectedInput);
    const collectedReplay = await boxPost('/boxes/collections', collectedInput);
    const collectionConflict = await boxPost('/boxes/collections', {...collectedInput, amount: '99'});
    if (collected.status !== 201 || collected.body.amountPaise !== 1234 || collected.body.ownerProfileLegacyId !== 'FE-1'
      || collectedReplay.status !== 200 || collectedReplay.body.id !== collected.body.id
      || collectionConflict.status !== 409 || collectionConflict.body.code !== 'IDEMPOTENCY_CONFLICT'
      || await foundation.collection('boxcollections').countDocuments({operationId: collectedInput.operationId}) !== 1)
      throw Error(`Part 05 cross-Profile Collection/replay failed: HTTP ${collected.status}: ${JSON.stringify(collected.body)}`);
    const immutableCollection = await request(app).patch(`/api/v1/boxes/collections/${collected.body.id}`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send({amount: '99'});
    if (immutableCollection.status !== 405 || immutableCollection.body.code !== 'IMMUTABLE_BOX_HISTORY') throw Error('Part 05 Collection history was editable');
    const stockReconciliation = await foundation.collection('boxunits').aggregate([{$group: {_id: '$location', count: {$sum: 1}}}]).toArray();
    if (stockReconciliation.reduce((total, row) => total + row.count, 0) !== 3
      || await foundation.collection('boxunits').countDocuments({location: 'stock'}) !== 2
      || await foundation.collection('boxunits').countDocuments({location: 'lost', lostReturned: true}) !== 1)
      throw Error('Part 05 physical Box stock was duplicated or not reconciled');
    const crossTracking = await request(app).get('/api/v1/boxes/collections/tracking?profileId=FE-1').set('Cookie', adminCookie);
    const crossOthers = await request(app).get('/api/v1/boxes/collections/by-others?profileId=FE-1').set('Cookie', adminCookie);
    const customerList = await request(app).get('/api/v1/boxes/customers?profileId=FE-1&query=Fixture').set('Cookie', adminCookie);
    const issuedBoxes = await request(app).get('/api/v1/boxes/issued?profileId=FE-2').set('Cookie', adminCookie);
    if (crossTracking.status !== 200 || crossTracking.body.rows?.length !== 3 || !crossTracking.body.rows.some(row => row.id === collected.body.id && !!row.time)
      || crossOthers.status !== 200 || !crossOthers.body.rows?.some(row => row.id === collected.body.id && row.ownerProfileLegacyId === 'FE-1')
      || customerList.status !== 200 || !customerList.body.customers?.some(row => row.legacyId === 'C-1' && row.ownerProfileLegacyId === 'FE-1' && row.status === 'Non-Active')
      || issuedBoxes.status !== 200 || !issuedBoxes.body.units?.some(unit => unit.legacyId === unit1 && unit.lostReason === 'Synthetic lost report'))
      throw Error(`Part 05 Customer/Collection/Issued views failed: HTTP ${crossTracking.status}/${crossOthers.status}/${customerList.status}/${issuedBoxes.status}`);
    const customerExport = await request(app).get('/api/v1/boxes/export?view=customers&format=download&profileId=FE-1&query=Fixture').set('Cookie', adminCookie);
    if (customerExport.status !== 200 || !customerExport.body.rows?.some(row => row[0] === 'Fixture Customer') || customerExport.body.rows?.length !== 1)
      throw Error('Part 05 scoped Customer export did not preserve filters');
    const addressSearch = await request(app).get('/api/v1/boxes/customers?query=New%20Street').set('Cookie', adminCookie);
    if (addressSearch.status !== 200 || !addressSearch.body.customers?.some(row => row.legacyId === createdCustomer.body.legacyId && row.address === 'New Street'))
      throw Error('Part 05 Customer address search failed');
    const staffId = new ObjectId();
    await foundation.collection('users').insertOne({_id: staffId, email: 'box-staff@fixture.invalid', passwordHash: hash, role: 'staff', active: true,
      departmentIds: [new ObjectId(departmentId)], activeDepartmentId: new ObjectId(departmentId), profileId: 'FE-2', permissionsVersion: 0});
    const staffAccess = await request(app).put(`/api/v1/admin/users/${staffId}/departments/${departmentId}/access`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({grants: [{nodeId: 'contacts.profile', level: 'view', scope: 'ownProfile'}, {nodeId: 'inventory.boxes', level: 'full', scope: 'allApplicable'}]});
    if (staffAccess.status !== 200) throw Error('Part 05 Field Executive/PRO operational access configuration failed');
    const staffLogin = await request(app).post('/api/v1/auth/login').set('Origin', process.env.WEB_ORIGIN).send({username: 'box-staff@fixture.invalid', password: 'fixture-password'});
    const staffCookie = staffLogin.headers['set-cookie']?.[0]?.split(';')[0];
    if (staffLogin.status !== 200 || !staffCookie) throw Error('Part 05 staff login failed');
    const staffCustomerSearch = await request(app).get('/api/v1/boxes/customers?purpose=addCollection&query=Fixture').set('Cookie', staffCookie);
    const forbiddenAdminMove = await request(app).post('/api/v1/boxes/profile-issue').set('Origin', process.env.WEB_ORIGIN).set('Cookie', staffCookie)
      .send({operationId: 'fixture-box-staff-admin-denied', profileId: 'FE-2', unitIds: [stockList.body.units[2].legacyId]});
    const staffCollected = await request(app).post('/api/v1/boxes/collections').set('Origin', process.env.WEB_ORIGIN).set('Cookie', staffCookie)
      .send({operationId: 'fixture-box-staff-collection-1', profileId: 'me', customerId: 'C-1', amount: '5'});
    const staffRow = await foundation.collection('boxcollections').findOne({operationId: 'fixture-box-staff-collection-1'});
    if (staffCustomerSearch.status !== 200 || !staffCustomerSearch.body.customers?.some(row => row.legacyId === 'C-1')
      || forbiddenAdminMove.status !== 403 || forbiddenAdminMove.body.code !== 'ADMIN_REQUIRED' || staffCollected.status !== 201
      || staffRow?.collectedByLegacyId !== 'FE-2' || String(staffRow?.actorId) !== String(staffId) || String(staffRow?.departmentId) !== departmentId)
      throw Error(`Part 05 non-Admin cross-Profile operation/attribution or Admin stock restriction failed: HTTP ${staffCustomerSearch.status}/${forbiddenAdminMove.status}/${staffCollected.status}`);
    const management = await request(app).post('/api/v1/admin/departments').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({name: 'Management', category: 'management'});
    if (management.status !== 201) throw Error('Part 05 Management Department creation failed');
    const managerId = new ObjectId();
    await foundation.collection('users').insertOne({_id: managerId, email: 'manager@fixture.invalid', passwordHash: hash, role: 'staff', active: true,
      departmentIds: [new ObjectId(management.body.id)], activeDepartmentId: new ObjectId(management.body.id), permissionsVersion: 0});
    const managementApplicability = await request(app).put(`/api/v1/admin/departments/${management.body.id}/applicability/inventory.boxes`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({eligibleDepartmentIds: [departmentId, management.body.id]});
    if (managementApplicability.status !== 200) throw Error('Part 05 Management applicability failed');
    const managerLogin = await request(app).post('/api/v1/auth/login').set('Origin', process.env.WEB_ORIGIN).send({username: 'manager@fixture.invalid', password: 'fixture-password'});
    const managerCookie = managerLogin.headers['set-cookie']?.[0]?.split(';')[0];
    const managerList = await request(app).get('/api/v1/boxes/customers?query=Fixture').set('Cookie', managerCookie);
    const managerDenied = await request(app).post('/api/v1/boxes/collections').set('Origin', process.env.WEB_ORIGIN).set('Cookie', managerCookie)
      .send({operationId: 'fixture-manager-unconfigured', profileId: 'FE-1', customerId: 'C-1', amount: '1'});
    if (managerList.status !== 200 || !managerList.body.customers?.some(row => row.legacyId === 'C-1') || managerDenied.status !== 403)
      throw Error(`Part 05 Management view-only rule failed: HTTP ${managerList.status}/${managerDenied.status}`);
    const cashier = await request(app).post('/api/v1/admin/departments').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({name: 'Cashier', category: 'cashier'});
    if (cashier.status !== 201) throw Error('Part 05 Cashier Department creation failed');
    const cashierApplicability = await request(app).put(`/api/v1/admin/departments/${cashier.body.id}/applicability/inventory.boxes`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({eligibleDepartmentIds: [departmentId, cashier.body.id]});
    if (cashierApplicability.status !== 400 || cashierApplicability.body.code !== 'BOX_CASHIER_EXCLUDED')
      throw Error('Part 05 Cashier was accepted as a Boxes applicable Department');
    const cashierId = new ObjectId();
    await foundation.collection('users').insertOne({_id: cashierId, email: 'cashier@fixture.invalid', passwordHash: hash, role: 'staff', active: true,
      departmentIds: [new ObjectId(cashier.body.id)], activeDepartmentId: new ObjectId(cashier.body.id), permissionsVersion: 0});
    await foundation.collection('useraccesspermissions').insertOne({userId: cashierId, departmentId: new ObjectId(cashier.body.id), grants: [{nodeId: 'inventory.boxes', level: 'full', scope: 'allApplicable'}]});
    const cashierLogin = await request(app).post('/api/v1/auth/login').set('Origin', process.env.WEB_ORIGIN).send({username: 'cashier@fixture.invalid', password: 'fixture-password'});
    const cashierList = await request(app).get('/api/v1/boxes/orders').set('Cookie', cashierLogin.headers['set-cookie']?.[0]?.split(';')[0]);
    if (cashierList.status !== 403) throw Error('Part 05 Cashier obtained Boxes access despite exclusion');
    // Part 06 exercises real transaction, draft, replay, and rollback behavior
    // against this disposable replica set, never the legacy database.
    const nonFieldApplicability = await request(app).put(`/api/v1/admin/departments/${operationsId}/applicability/transactions.bills`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({eligibleDepartmentIds: [departmentId, office.body.id]});
    if (nonFieldApplicability.status !== 200) throw Error('Part 06 Non-Field Bill applicability setup failed');
    const searchApplicability = await request(app).put(`/api/v1/admin/departments/${operationsId}/applicability/search`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({eligibleDepartmentIds: [departmentId, office.body.id]});
    if (searchApplicability.status !== 200) throw Error('Part 06 Search applicability setup failed');
    const officeProfileId = new ObjectId();
    await foundation.collection('profiles').insertOne({_id: officeProfileId, legacyId: 'OFFICE-1', name: 'Fixture Office', mobile: '707', status: 'Active',
      departmentId: new ObjectId(office.body.id), advancePaise: 0, version: 0, periods: [], salaryGroups: [], legacyDataJson: '{}'});
    const firstOfficeIssueId = new ObjectId(), secondOfficeIssueId = new ObjectId();
    const issueBook = (id, issueId) => ({itemKey: `${issueId}:${id}`, bookLegacyId: id, number: id, type: 'MB', status: 'Issued', periodSource: 'unresolved'});
    await foundation.collection('bookissues').insertMany([
      {_id: firstOfficeIssueId, legacyId: 'ISS-OFFICE-1', profileLegacyId: 'OFFICE-1', profileId: officeProfileId, issueDate: todayPart03,
        books: ['NF-1', 'NF-2'].map(id => issueBook(id, 'ISS-OFFICE-1')), rawJson: '{}'},
      {_id: secondOfficeIssueId, legacyId: 'ISS-OFFICE-2', profileLegacyId: 'OFFICE-1', profileId: officeProfileId, issueDate: todayPart03,
        books: ['NF-3', 'NF-4'].map(id => issueBook(id, 'ISS-OFFICE-2')), rawJson: '{}'},
    ]);
    await foundation.collection('books').insertMany(['NF-1', 'NF-2', 'NF-3', 'NF-4', 'NF-5'].map((id, index) => ({legacyId: id, bookNo: id,
      type: 'MB', status: 'Issued', issuedToLegacyId: 'OFFICE-1', profileLegacyId: 'OFFICE-1', issueDate: todayPart03,
      rawJson: JSON.stringify({serial: `O${index + 1}`, leafRanges: [{start: 1, end: 10}]})})));
    const officeProfiles = await request(app).get('/api/v1/non-field-bills/profiles?search=Fixture%20Office').set('Cookie', adminCookie);
    if (officeProfiles.status !== 200 || officeProfiles.body.profiles?.length !== 1 || officeProfiles.body.profiles[0].legacyId !== 'OFFICE-1')
      throw Error(`Part 06 Office Profile selection failed: HTTP ${officeProfiles.status}: ${JSON.stringify(officeProfiles.body)}`);
    const officeBillStaffId = new ObjectId();
    await foundation.collection('users').insertOne({_id: officeBillStaffId, email: 'bills-staff@fixture.invalid', passwordHash: hash, role: 'staff', active: true,
      departmentIds: [new ObjectId(operationsId)], activeDepartmentId: new ObjectId(operationsId), permissionsVersion: 0});
    await foundation.collection('useraccesspermissions').insertOne({userId: officeBillStaffId, departmentId: new ObjectId(operationsId),
      grants: [{nodeId: 'transactions.bills', level: 'full', scope: 'allApplicable'}, {nodeId: 'search', level: 'view', scope: 'allApplicable'}]});
    const billStaffLogin = await request(app).post('/api/v1/auth/login').set('Origin', process.env.WEB_ORIGIN)
      .send({username: 'bills-staff@fixture.invalid', password: 'fixture-password'});
    const billStaffCookie = billStaffLogin.headers['set-cookie']?.[0]?.split(';')[0];
    await foundation.collection('books').insertOne({legacyId: 'UNOWNED-1', bookNo: 'UNOWNED-1', status: 'Issued', rawJson: '{malformed'});
    await foundation.collection('digitalbooks').insertOne({legacyId: 'DIGITAL-UNOWNED', bookNo: 'DIGITAL-UNOWNED', type: 'MB', status: 'Issued', rawJson: '{}'});
    const unownedAdmin = await request(app).get('/api/v1/search?kind=book&q=UNOWNED-1').set('Cookie', adminCookie);
    const unownedStaff = await request(app).get('/api/v1/search?kind=book&q=UNOWNED-1').set('Cookie', billStaffCookie);
    const digitalStaff = await request(app).get('/api/v1/search?kind=digital&q=DIGITAL-UNOWNED').set('Cookie', billStaffCookie);
    if (unownedAdmin.status !== 200 || unownedAdmin.body.results?.length !== 1 || unownedStaff.status !== 200 || unownedStaff.body.results?.length !== 0
      || digitalStaff.status !== 200 || digitalStaff.body.results?.length !== 0)
      throw Error(`Part 06 unowned Search visibility/malformed legacy row failed: HTTP ${unownedAdmin.status}/${unownedStaff.status}/${digitalStaff.status}`);
    const firstLine = {bookLegacyId: 'NF-1', status: 'Collected', amountPaise: 1500};
    const draftBody = {operationId: 'fixture-nf-draft-create', profileId: 'OFFICE-1', date: todayPart03, lines: [firstLine]};
    const forbiddenDraft = await request(app).post('/api/v1/non-field-bills/drafts').set('Origin', process.env.WEB_ORIGIN).set('Cookie', billStaffCookie).send(draftBody);
    if (billStaffLogin.status !== 200 || forbiddenDraft.status !== 403 || await foundation.collection('billdrafts').countDocuments({}) !== 0)
      throw Error('Part 06 non-Admin created an administrative Non-Field Bill draft');
    const draft = await request(app).post('/api/v1/non-field-bills/drafts').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send(draftBody);
    const draftReplay = await request(app).post('/api/v1/non-field-bills/drafts').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send(draftBody);
    const draftConflict = await request(app).post('/api/v1/non-field-bills/drafts').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({...draftBody, note: 'Different request'});
    if (draft.status !== 201 || draftReplay.status !== 200 || draftReplay.body.draft?.id !== draft.body.draft?.id
      || draftReplay.body.draft?.version !== 0 || draftConflict.status !== 409 || draftConflict.body.code !== 'IDEMPOTENCY_CONFLICT')
      throw Error(`Part 06 draft creation/replay/conflict failed: HTTP ${draft.status}/${draftReplay.status}/${draftConflict.status}`);
    const editedDraft = await request(app).post('/api/v1/non-field-bills/drafts').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({...draftBody, operationId: 'fixture-nf-draft-edit', draftId: draft.body.draft.id, expectedVersion: 0, note: 'Office settlement'});
    const editedReplay = await request(app).post('/api/v1/non-field-bills/drafts').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({...draftBody, operationId: 'fixture-nf-draft-edit', draftId: draft.body.draft.id, expectedVersion: 0, note: 'Office settlement'});
    const staleDraft = await request(app).post('/api/v1/non-field-bills/drafts').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({...draftBody, operationId: 'fixture-nf-draft-stale', draftId: draft.body.draft.id, expectedVersion: 0});
    const originalReplayAfterEdit = await request(app).post('/api/v1/non-field-bills/drafts').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send(draftBody);
    if (editedDraft.status !== 200 || editedDraft.body.draft?.id !== draft.body.draft.id || editedDraft.body.draft?.version !== 1
      || editedReplay.status !== 200 || editedReplay.body.draft?.version !== 1
      || staleDraft.status !== 409 || staleDraft.body.code !== 'VERSION_CONFLICT'
      || originalReplayAfterEdit.status !== 409 || originalReplayAfterEdit.body.code !== 'IDEMPOTENCY_CONFLICT'
      || await foundation.collection('billdrafts').countDocuments({}) !== 1)
      throw Error(`Part 06 draft edit/version check failed: HTTP ${editedDraft.status}/${staleDraft.status}/${originalReplayAfterEdit.status}: ${JSON.stringify(editedDraft.body)}`);
    const billBody = {operationId: 'fixture-nf-bill-1', profileId: 'OFFICE-1', draftId: draft.body.draft.id, date: todayPart03,
      note: 'Office settlement', lines: [firstLine, {bookLegacyId: 'NF-2', status: 'Non Collected', amountPaise: 0}]};
    const createdBill = await request(app).post('/api/v1/non-field-bills').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send(billBody);
    const billReplay = await request(app).post('/api/v1/non-field-bills').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send(billBody);
    const billConflict = await request(app).post('/api/v1/non-field-bills').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({...billBody, lines: [{...firstLine, amountPaise: 1900}]});
    if (createdBill.status !== 201 || createdBill.body.bill?.summary?.totalPaise !== 1500
      || billReplay.status !== 200 || billReplay.body.bill?.id !== createdBill.body.bill.id
      || billConflict.status !== 409 || billConflict.body.code !== 'IDEMPOTENCY_CONFLICT'
      || await foundation.collection('billdrafts').countDocuments({}) !== 0
      || await foundation.collection('books').findOne({legacyId: 'NF-1'}).then(book => book.status) !== 'Collected'
      || await foundation.collection('books').findOne({legacyId: 'NF-2'}).then(book => book.status) !== 'Issued')
      throw Error(`Part 06 Non-Field Bill/replay/stock failed: HTTP ${createdBill.status}/${billReplay.status}/${billConflict.status}: ${JSON.stringify(createdBill.body)}`);
    const orphanBill = await request(app).post('/api/v1/non-field-bills').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-nf-orphan-bill', profileId: 'OFFICE-1', date: todayPart03, lines: [{bookLegacyId: 'NF-5', status: 'Collected', amountPaise: 100}]});
    if (orphanBill.status !== 409 || orphanBill.body.code !== 'BOOK_ISSUE_NOT_FOUND') throw Error('Part 06 orphan Book silently generated a Bill without return history');
    const returnBody = {operationId: 'fixture-nf-return-1', profileId: 'OFFICE-1', date: todayPart03, bookLegacyIds: ['NF-2', 'NF-3']};
    const returned = await request(app).post('/api/v1/non-field-bills/return-non-collected').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send(returnBody);
    const returnReplay = await request(app).post('/api/v1/non-field-bills/return-non-collected').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send(returnBody);
    const returnConflict = await request(app).post('/api/v1/non-field-bills/return-non-collected').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({...returnBody, date: offsetDay(1)});
    const orphanReturn = await request(app).post('/api/v1/non-field-bills/return-non-collected').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-nf-orphan-return', profileId: 'OFFICE-1', date: todayPart03, bookLegacyIds: ['NF-5']});
    if (returned.status !== 200 || returned.body.count !== 2 || returnReplay.status !== 200 || returnReplay.body.created !== false || returnReplay.body.count !== 2
      || returnConflict.status !== 409 || returnConflict.body.code !== 'IDEMPOTENCY_CONFLICT'
      || orphanReturn.status !== 409 || orphanReturn.body.code !== 'BOOK_ISSUE_NOT_FOUND'
      || await foundation.collection('bookreturns').countDocuments({operationId: {$regex: '^fixture-nf-return-1:'}}) !== 2)
      throw Error(`Part 06 return/replay/conflict/orphan failed: HTTP ${returned.status}/${returnReplay.status}/${returnConflict.status}/${orphanReturn.status}: ${JSON.stringify(returned.body)}`);
    const beforeRollback = await foundation.collection('sequences').findOne({key: 'billNo'});
    const collision = await request(app).post('/api/v1/non-field-bills').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: returnBody.operationId, profileId: 'OFFICE-1', date: todayPart03,
        lines: [{bookLegacyId: 'NF-4', status: 'Collected', amountPaise: 300}]});
    const afterRollback = await foundation.collection('sequences').findOne({key: 'billNo'});
    if (collision.status < 400 || await foundation.collection('bills').countDocuments({operationId: returnBody.operationId}) !== 0
      || afterRollback?.value !== beforeRollback?.value || await foundation.collection('books').findOne({legacyId: 'NF-4'}).then(book => book.status) !== 'Issued')
      throw Error(`Part 06 failed transaction consumed stock or Bill number: HTTP ${collision.status}: ${JSON.stringify(collision.body)}`);
    const partialBody = {operationId: 'fixture-nf-partial-1', profileId: 'OFFICE-1', date: todayPart03,
      lines: [{bookLegacyId: 'NF-4', status: 'Partial', amountPaise: 300, leaves: [1, 2]}]};
    const partialBill = await request(app).post('/api/v1/non-field-bills').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send(partialBody);
    const partiallyHeld = await foundation.collection('books').findOne({legacyId: 'NF-4'});
    const partialView = await request(app).get('/api/v1/book-issues/profiles/OFFICE-1').set('Cookie', adminCookie);
    if (partialBill.status !== 201 || partiallyHeld?.status !== 'Partial' || partiallyHeld?.issuedToLegacyId !== 'OFFICE-1'
      || JSON.stringify(JSON.parse(partiallyHeld.rawJson).collectedLeaves) !== '[1,2]'
      || !partialView.body.issues?.some(issue => issue.id === String(secondOfficeIssueId) && issue.items.some(item => item.bookLegacyId === 'NF-4' && !item.returned)))
      throw Error(`Part 06 Partial Bill lost custody or marked the Issue returned: HTTP ${partialBill.status}: ${JSON.stringify(partialView.body)}`);
    const duplicateLeaves = await request(app).post('/api/v1/non-field-bills').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({...partialBody, operationId: 'fixture-nf-partial-duplicate', lines: [{bookLegacyId: 'NF-4', status: 'Partial', amountPaise: 300, leaves: [2, 3]}]});
    if (duplicateLeaves.status !== 409 || duplicateLeaves.body.code !== 'DUPLICATE_LEAVES')
      throw Error(`Part 06 Partial Bill accepted a previously collected leaf: HTTP ${duplicateLeaves.status}: ${JSON.stringify(duplicateLeaves.body)}`);
    const completedPartial = await request(app).post('/api/v1/non-field-bills').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({operationId: 'fixture-nf-partial-complete', profileId: 'OFFICE-1', date: todayPart03,
        lines: [{bookLegacyId: 'NF-4', status: 'Collected', amountPaise: 500}]});
    const fullyCollected = await foundation.collection('books').findOne({legacyId: 'NF-4'});
    const completedPartialBill = await foundation.collection('bills').findOne({operationId: 'fixture-nf-partial-complete'});
    if (completedPartial.status !== 201 || fullyCollected?.status !== 'Collected' || fullyCollected?.issuedToLegacyId
      || JSON.stringify(JSON.parse(completedPartialBill?.rawJson ?? '{}').lines?.[0]?.leaves) !== '[3,4,5,6,7,8,9,10]')
      throw Error(`Part 06 completing a Partial Bill did not collect only the remaining leaves: HTTP ${completedPartial.status}`);
    // Part 07 tests an Office allocation and two real receipt transactions.
    const officeDigitalAccess = await request(app).put(`/api/v1/admin/users/${adminId}/departments/${office.body.id}/access`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({grants: [{nodeId: 'transactions.digitalPayment', level: 'full', scope: 'allApplicable'},
        {nodeId: 'inventory.digitalBooks', level: 'full', scope: 'allApplicable'}]});
    const officeDigitalApplicability = await request(app).put(`/api/v1/admin/departments/${office.body.id}/applicability/transactions.digitalPayment`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({eligibleDepartmentIds: [office.body.id]});
    const activateOffice = await request(app).post('/api/v1/auth/active-department').set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie).send({departmentId: office.body.id});
    if (officeDigitalAccess.status !== 200 || officeDigitalApplicability.status !== 200 || activateOffice.status !== 200)
      throw Error('Part 07 Office authorization setup failed');
    const postDigital = (path, body, cookie = adminCookie) => request(app).post(`/api/v1/digital-payments/${path}`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', cookie).send(body);
    const purpose = await postDigital('purposes', {operationId: 'fixture-digital-purpose', name: 'Building'});
    if (purpose.status !== 201 || !purpose.body.id) throw Error(`Part 07 common Purpose creation failed: HTTP ${purpose.status}: ${JSON.stringify(purpose.body)}`);
    const generated = await postDigital('books', {operationId: 'fixture-digital-books', type: 'Donation', firstBookNo: 10, count: 2, firstLeaf: 101, leavesPerBook: 2, date: todayPart03});
    const generatedReplay = await postDigital('books', {operationId: 'fixture-digital-books', type: 'Donation', firstBookNo: 10, count: 2, firstLeaf: 101, leavesPerBook: 2, date: todayPart03});
    if (generated.status !== 201 || generated.body.books?.length !== 2 || generatedReplay.status !== 200
      || generatedReplay.body.books?.[0]?.id !== generated.body.books[0].id) throw Error(`Part 07 Book generation/replay failed: HTTP ${generated.status}/${generatedReplay.status}`);
    const book1 = generated.body.books[0], book2 = generated.body.books[1];
    const overlapping = await postDigital('books', {operationId: 'fixture-digital-overlap', type: 'Donation', firstBookNo: 12, count: 1, firstLeaf: 102, leavesPerBook: 2, date: todayPart03});
    if (overlapping.status !== 409 || overlapping.body.code !== 'DUPLICATE_BOOK_OR_LEAF') throw Error('Part 07 accepted overlapping Digital Book leaves');
    const issued = await postDigital('books/issue', {operationId: 'fixture-digital-issue', profileId: 'OFFICE-1', bookIds: [book1.id], date: todayPart03});
    const duplicateType = await postDigital('books/issue', {operationId: 'fixture-digital-issue-again', profileId: 'OFFICE-1', bookIds: [book2.id], date: todayPart03});
    if (issued.status !== 201 || duplicateType.status !== 409 || duplicateType.body.code !== 'TYPE_ALREADY_ISSUED')
      throw Error(`Part 07 Book Issue or per-Type limit failed: HTTP ${issued.status}/${duplicateType.status}: ${JSON.stringify(issued.body)}`);
    const office2Id = new ObjectId();
    await foundation.collection('profiles').insertOne({_id: office2Id, legacyId: 'OFFICE-2', name: 'Second Office', mobile: '889', status: 'Active',
      departmentId: new ObjectId(office.body.id), advancePaise: 0, version: 0, periods: [], legacyDataJson: '{}'});
    const crossCustomer = await postDigital('customers', {operationId: 'fixture-digital-cross-customer', profileId: 'OFFICE-2', name: 'Fixture Donor', mobile: '889900', place: 'Madavoor'});
    if (crossCustomer.status !== 201) throw Error(`Part 07 cross-Profile Customer setup failed: HTTP ${crossCustomer.status}: ${JSON.stringify(crossCustomer.body)}`);
    const officeStaffId = new ObjectId();
    await foundation.collection('users').insertOne({_id: officeStaffId, email: 'digital-office@fixture.invalid', passwordHash: hash, role: 'staff', active: true,
      departmentIds: [new ObjectId(office.body.id)], activeDepartmentId: new ObjectId(office.body.id), profileId: 'OFFICE-1', permissionsVersion: 0});
    await foundation.collection('useraccesspermissions').insertOne({userId: officeStaffId, departmentId: new ObjectId(office.body.id),
      grants: [{nodeId: 'transactions.digitalPayment', level: 'full', scope: 'allApplicable'}]});
    const officeLogin = await request(app).post('/api/v1/auth/login').set('Origin', process.env.WEB_ORIGIN)
      .send({username: 'digital-office@fixture.invalid', password: 'fixture-password'});
    const officeCookie = officeLogin.headers['set-cookie']?.[0]?.split(';')[0];
    const officeHome = await request(app).get('/api/v1/digital-payments').set('Cookie', officeCookie);
    const visibleCustomers = await request(app).get('/api/v1/digital-payments/customers?search=Fixture').set('Cookie', officeCookie);
    if (officeLogin.status !== 200 || officeHome.body.profiles?.length !== 1 || officeHome.body.profiles[0].legacyId !== 'OFFICE-1'
      || !visibleCustomers.body.customers?.some(row => row.id === crossCustomer.body.customer?.id && row.ownerProfileLegacyId === 'OFFICE-2'))
      throw Error(`Part 07 Office own allocation and cross-Profile Customer visibility failed: HTTP ${officeHome.status}/${visibleCustomers.status}`);
    const staffIssue = await postDigital('books/issue', {operationId: 'fixture-digital-staff-issue', profileId: 'OFFICE-1', bookIds: [book2.id], date: todayPart03}, officeCookie);
    const staffPurpose = await postDigital('purposes', {operationId: 'fixture-digital-staff-common', name: 'Unauthorized'}, officeCookie);
    if (staffIssue.status !== 403 || staffPurpose.status !== 403) throw Error('Part 07 Office staff gained Book Issue or common Purpose administration');
    const payBody = {operationId: 'fixture-digital-payment-1', profileId: 'OFFICE-1', bookId: book1.id, leaf: 101,
      customerId: crossCustomer.body.customer.id, date: todayPart03, cash: '12.50', bank: '2', purposes: [{purposeId: purpose.body.id, amount: '14.50'}], description: 'Building fund'};
    const otherProfileAttempt = await postDigital('receipts', {...payBody, operationId: 'fixture-digital-other-profile', profileId: 'OFFICE-2'}, officeCookie);
    const payment = await postDigital('receipts', payBody, officeCookie);
    const paymentReplay = await postDigital('receipts', payBody, officeCookie);
    const paymentConflict = await postDigital('receipts', {...payBody, cash: '99'}, officeCookie);
    const leafConflict = await postDigital('receipts', {...payBody, operationId: 'fixture-digital-used-leaf'}, officeCookie);
    if (otherProfileAttempt.status !== 403 || payment.status !== 201 || payment.body.receipt?.totalPaise !== 1450
      || payment.body.receipt?.ownerProfileLegacyId !== 'OFFICE-2' || String((await foundation.collection('digitalreceipts').findOne({operationId: payBody.operationId}))?.actorId) !== String(officeStaffId)
      || paymentReplay.status !== 200 || paymentReplay.body.receipt?.id !== payment.body.receipt?.id
      || paymentConflict.status !== 409 || paymentConflict.body.code !== 'IDEMPOTENCY_CONFLICT'
      || leafConflict.status !== 409 || leafConflict.body.code !== 'LEAF_NOT_AVAILABLE'
      || await foundation.collection('digitalreceipts').countDocuments({bookLegacyId: book1.legacyId}) !== 1)
      throw Error(`Part 07 payment/replay/permission/stock failed: HTTP ${otherProfileAttempt.status}/${payment.status}/${paymentReplay.status}/${paymentConflict.status}/${leafConflict.status}: ${JSON.stringify(payment.body)}`);
    const secondPayment = await postDigital('receipts', {...payBody, operationId: 'fixture-digital-payment-2', leaf: 102, cash: '5', bank: '0',
      purposes: [{purposeId: purpose.body.id, amount: '5'}]}, officeCookie);
    const usedBook = await foundation.collection('digitalbooks').findOne({_id: new ObjectId(book1.id)});
    const collections = await request(app).get('/api/v1/digital-payments/collections?search=Fixture').set('Cookie', officeCookie);
    const handover = await request(app).get('/api/v1/digital-payments/handover?profileId=me').set('Cookie', officeCookie);
    if (secondPayment.status !== 201 || usedBook?.status !== 'Collected' || usedBook?.usedLeaves !== 2
      || collections.status !== 200 || collections.body.rows?.length !== 2 || handover.status !== 200
      || handover.body.cashPaise !== 1750 || handover.body.bankPaise !== 200)
      throw Error(`Part 07 Collection/Handover balance mismatch: HTTP ${secondPayment.status}/${collections.status}/${handover.status}: ${JSON.stringify(handover.body)}`);
    const returnedBook = await postDigital('books/return', {operationId: 'fixture-digital-return', profileId: 'OFFICE-1', bookIds: [book1.id], date: todayPart03});
    const reissuedType = await postDigital('books/issue', {operationId: 'fixture-digital-reissue', profileId: 'OFFICE-1', bookIds: [book2.id], date: todayPart03});
    if (returnedBook.status !== 201 || reissuedType.status !== 201 || await foundation.collection('digitalbooks').findOne({_id: new ObjectId(book1.id)}).then(book => book.status) !== 'Collected')
      throw Error(`Part 07 Return-before-reissue rule failed: HTTP ${returnedBook.status}/${reissuedType.status}`);
    const cashierDigitalAccess = await request(app).put(`/api/v1/admin/users/${cashierId}/departments/${cashier.body.id}/access`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({grants: [{nodeId: 'transactions.digitalPayment.handover', level: 'view', scope: 'allApplicable'}]});
    const cashierDigitalApplicable = await request(app).put(`/api/v1/admin/departments/${cashier.body.id}/applicability/transactions.digitalPayment.handover`).set('Origin', process.env.WEB_ORIGIN).set('Cookie', adminCookie)
      .send({eligibleDepartmentIds: [office.body.id]});
    const cashierDigitalCookie = cashierLogin.headers['set-cookie']?.[0]?.split(';')[0];
    const cashierDigitalHome = await request(app).get('/api/v1/digital-payments').set('Cookie', cashierDigitalCookie);
    const cashierPayment = await postDigital('receipts', {...payBody, operationId: 'fixture-cashier-payment'}, cashierDigitalCookie);
    if (cashierDigitalAccess.status !== 200 || cashierDigitalApplicable.status !== 200 || cashierDigitalHome.status !== 200
      || !cashierDigitalHome.body.permissions?.handover || cashierDigitalHome.body.permissions?.payment || cashierPayment.status !== 403)
      throw Error(`Part 07 Cashier Handover-only access failed: HTTP ${cashierDigitalHome.status}/${cashierPayment.status}`);
    const migratedPort = await freePort();
    const migratedServer = spawn(process.execPath, ['dist/server.js'], {cwd: path.resolve(import.meta.dirname, '../..'),
      env: {...process.env, NODE_ENV: 'production', PORT: String(migratedPort), WEB_ORIGIN: 'https://fixture.invalid',
        MONGODB_URI: `mongodb://127.0.0.1:${port}/foundation?directConnection=true`}, stdio: 'ignore'});
    try {
      let ready = false;
      for (let attempt = 0; attempt < 80; attempt++) {
        if (migratedServer.exitCode !== null) throw Error(`Migrated production server exited before readiness: ${migratedServer.exitCode}`);
        try {ready = (await fetch(`http://127.0.0.1:${migratedPort}/ready`)).ok;} catch { /* Startup is still creating indexes. */ }
        if (ready) break;
        await sleep(250);
      }
      if (!ready) throw Error('Migrated production server did not become ready');
      const required = [
        ['bookreturns', 'operationId_1'], ['bills', 'operationId_1'], ['billdrafts', 'operationId_1'], ['billdrafts', 'operationIds_1'], ['sequences', 'key_1'],
        ['digitalreceipts', 'operationId_1'], ['digitalreceipts', 'bookId_1_leaf_1'], ['digitaloperations', 'operationId_1'],
      ];
      for (const [name, indexName] of required) {
        const indexes = await foundation.collection(name).indexes();
        if (!indexes.some(index => index.name === indexName && index.unique))
          throw Error(`Migrated production server did not create required unique index ${name}.${indexName}`);
      }
    } finally {migratedServer.kill();}
    const oldDepartmentId = new ObjectId();
    await foundation.collection('departments').insertOne({_id: oldDepartmentId, name: 'Uncategorized Fixture', normalizedName: 'uncategorized fixture', version: 0});
    const configuredLegacyDepartment = await request(app).patch(`/api/v1/admin/departments/${oldDepartmentId}`).set('Origin', process.env.WEB_ORIGIN)
      .set('Cookie', adminCookie).send({name: 'Uncategorized Fixture', category: 'other', version: 0});
    if (configuredLegacyDepartment.status !== 200 || configuredLegacyDepartment.body.category !== 'other'
      || await foundation.collection('departments').countDocuments({_id: oldDepartmentId, category: 'other'}) !== 1)
      throw Error(`Configuring an existing uncategorized Department failed: HTTP ${configuredLegacyDepartment.status}: ${JSON.stringify(configuredLegacyDepartment.body)}`);
    if (await original.collection('users').countDocuments({}) !== 1 || await original.listCollections({name: 'sessions'}).hasNext()) throw Error('Original database was modified during isolated configuration tests');
    console.log('Isolated archive and selected Parts 01–07 stock, receipts, Customer, Purpose, Collection, Handover, rollback, idempotency, permissions and indexes passed; original source unchanged.');
  } finally {await mongoose.disconnect();}
} catch (error) {console.error(error); process.exitCode = 1;}
finally {
  await client?.close();
  const stop = new MongoClient(uri, {serverSelectionTimeoutMS: 1000});
  try {await stop.connect(); await stop.db('admin').command({shutdown: 1});} catch { /* Shutdown closes the connection. */ }
  finally {await stop.close();}
  for (let i = 0; i < 30 && !exited; i++) await sleep(200);
  if (!exited) child.kill();
  for (let i = 0; i < 30 && !exited; i++) await sleep(200);
  if (exited) fs.rmSync(folder, {recursive: true, force: true});
  else console.error('Isolated MongoDB did not exit; temporary directory retained:', folder);
}
