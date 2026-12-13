'use strict';
// Usernames and passwords of the sites. The file secrets.enc is encrypted with AES-256-GCM (key made with scrypt).
// There is no master password to type anymore: a random key is created once and kept in data/secret.key on this
// computer (the computer's own login protects it). An old secrets.enc made with a master password is converted
// once: the old password is asked one last time (unlock), then the file is re-saved with the local key.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// File format id of secrets.enc. Do NOT rename it: old secret files could no longer be opened.
const MAGIC = 'HADIUPDATER-SECRETS-1';
const KDF = { N: 131072, r: 8, p: 1 };
const key = (master, salt, k) => crypto.scryptSync(master, salt, 32, { ...k, maxmem: 512 * 1024 * 1024 });

class Secrets {
  constructor(file, keyFile) {
    this.file = file;
    this.keyFile = keyFile || path.join(path.dirname(file), 'secret.key');
    this.master = null;
    this.data = {};
    this.needsMigration = false;
  }
  // the local random key; created on first use
  localKey() {
    try {
      const k = fs.readFileSync(this.keyFile, 'utf8').trim();
      if (k.length >= 32) return k;
    } catch {}
    const k = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(path.dirname(this.keyFile), { recursive: true });
    fs.writeFileSync(this.keyFile + '.tmp', k, { mode: 0o600 });
    fs.renameSync(this.keyFile + '.tmp', this.keyFile);
    return k;
  }
  decrypt(master) {
    const f = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    const d = crypto.createDecipheriv('aes-256-gcm', key(master, Buffer.from(f.salt, 'base64'), f.kdf), Buffer.from(f.iv, 'base64'));
    d.setAuthTag(Buffer.from(f.tag, 'base64'));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(f.data, 'base64')), d.final()]).toString('utf8'));
  }
  // called at start: opens (or creates) the secrets with the local key, no password
  autoUnlock() {
    const k = this.localKey();
    if (!this.exists) {
      this.master = k;
      this.data = {};
      this.save();
      return { created: true };
    }
    try {
      this.data = this.decrypt(k);
      this.master = k;
      this.needsMigration = false;
      return { created: false };
    } catch {
      // file was made with the old master password: needs the old password one last time
      this.needsMigration = true;
      return { migrate: true };
    }
  }
  get exists() {
    return fs.existsSync(this.file);
  }
  get unlocked() {
    return this.master !== null;
  }
  // one-time conversion: the OLD master password opens the old file, then it is re-saved with the local key
  unlock(oldMaster) {
    oldMaster = String(oldMaster || '');
    if (!this.exists) return this.autoUnlock();
    let data;
    try {
      data = this.decrypt(oldMaster);
    } catch {
      throw Object.assign(new Error('BAD_MASTER'), { code: 'BAD_MASTER' });
    }
    this.data = data;
    this.master = this.localKey();
    this.save();
    this.needsMigration = false;
    return { created: false, migrated: true };
  }
  save() {
    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', key(this.master, salt, KDF), iv);
    const enc = Buffer.concat([c.update(JSON.stringify(this.data), 'utf8'), c.final()]);
    const out = { format: MAGIC, kdf: KDF, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: enc.toString('base64') };
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(out));
    fs.renameSync(this.file + '.tmp', this.file);
  }
  has(siteId) {
    return !!(this.data[siteId] && this.data[siteId].username && this.data[siteId].password);
  }
  get(siteId) {
    return this.data[siteId] || null;
  }
  // shared username/password of a whole category (stored under "group:<categoryId>"; a site id can never contain ":")
  hasGroup(catId) {
    return this.has('group:' + catId);
  }
  setGroup(catId, username, password) {
    this.set('group:' + catId, username, password);
  }
  removeGroup(catId) {
    this.remove('group:' + catId);
  }
  // what a site really uses: its own username/password if it has one, otherwise the one of its category
  source(siteId, catId) {
    return this.has(siteId) ? 'own' : this.hasGroup(catId) ? 'group' : null;
  }
  getFor(siteId, catId) {
    return this.has(siteId) ? this.data[siteId] : this.hasGroup(catId) ? this.data['group:' + catId] : null;
  }
  hasFor(siteId, catId) {
    return this.source(siteId, catId) !== null;
  }
  set(siteId, username, password) {
    if (!this.unlocked) throw new Error('LOCKED');
    this.data[siteId] = { username: String(username), password: String(password) };
    this.save();
  }
  // many at once with ONE save: { key: {username, password}, ... }
  setMany(entries) {
    if (!this.unlocked) throw new Error('LOCKED');
    for (const [k, v] of Object.entries(entries)) this.data[k] = { username: String(v.username), password: String(v.password) };
    this.save();
  }
  remove(siteId) {
    if (!this.unlocked) throw new Error('LOCKED');
    delete this.data[siteId];
    this.save();
  }
}

// Export file of passwords: encrypted with a password the person types for the file (not with the local key,
// so the file can be read on another computer).
function packExport(obj, password) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(password, salt, KDF), iv);
  const enc = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return { kdf: KDF, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: enc.toString('base64') };
}
function unpackExport(f, password) {
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key(password, Buffer.from(f.salt, 'base64'), { N: KDF.N, r: KDF.r, p: KDF.p }), Buffer.from(f.iv, 'base64'));
    d.setAuthTag(Buffer.from(f.tag, 'base64'));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(f.data, 'base64')), d.final()]).toString('utf8'));
  } catch {
    throw Object.assign(new Error('BAD_FILE_PASSWORD'), { code: 'BAD_FILE_PASSWORD' });
  }
}
module.exports = { Secrets, packExport, unpackExport };
