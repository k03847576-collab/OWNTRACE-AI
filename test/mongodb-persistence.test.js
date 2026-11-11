import assert from 'node:assert/strict';
import test from 'node:test';
import bcrypt from 'bcryptjs';
import { resolvePersistenceConfig } from '../server/config/persistence.js';
import { APPLICATION_REPOSITORY_METHODS, assertApplicationRepository } from '../server/data/repository.js';
import { MongoApplicationRepository } from '../server/data/mongodb-repository.js';
import { signUserToken, findVerifiedUserFromToken } from '../server/services/auth-tokens.js';
import { resetAdminPasswordInMongo, validateAdminPassword } from '../server/reset-admin-password.js';

function createMockMongoDb(users) {
  function matchesMongoQuery(doc, query) {
    if (query.$and) {
      return query.$and.every((sub) => matchesMongoQuery(doc, sub));
    }
    if (query.$or) {
      return query.$or.some((sub) => matchesMongoQuery(doc, sub));
    }
    for (const [key, val] of Object.entries(query)) {
      if (val && typeof val === 'object') {
        if ('$exists' in val) {
          const exists = key in doc && doc[key] !== undefined;
          if (val.$exists !== exists) return false;
        }
      } else {
        if (val === null) {
          if (doc[key] !== null && doc[key] !== undefined) return false;
        } else if (doc[key] !== val) {
          return false;
        }
      }
    }
    return true;
  }

  return {
    collection(name) {
      if (name !== 'users') throw new Error(`Collection ${name} not mocked`);
      return {
        async findOne(query) {
          return users.find((u) => matchesMongoQuery(u, query)) || null;
        },
      };
    },
  };
}

function createMockResetDb({ users = [], updateFails = false }) {
  const usersStore = users.map((u) => ({ ...u }));
  const auditsStore = [];
  const passwordResetsStore = [];

  return {
    usersStore,
    auditsStore,
    passwordResetsStore,
    db: {
      collection(name) {
        if (name === 'users') {
          return {
            find(query) {
              return {
                async toArray() {
                  if (query.email && query.email.$regex) {
                    const regex = query.email.$regex;
                    return usersStore.filter((u) => regex.test(u.email));
                  }
                  return usersStore;
                },
              };
            },
            async updateOne(filter, update) {
              if (updateFails) {
                return { acknowledged: false, matchedCount: 0, modifiedCount: 0 };
              }
              const idx = usersStore.findIndex(
                (u) => (u._id === filter._id || u.id === filter._id) && (!filter.role || u.role === filter.role)
              );
              if (idx === -1) {
                return { acknowledged: true, matchedCount: 0, modifiedCount: 0 };
              }
              if (update.$set) {
                usersStore[idx] = { ...usersStore[idx], ...update.$set };
              }
              return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
            },
          };
        }
        if (name === 'audits') {
          return {
            async insertOne(doc) {
              auditsStore.push(doc);
              return { acknowledged: true };
            },
          };
        }
        if (name === 'passwordResets') {
          return {
            async deleteMany(filter) {
              return { acknowledged: true };
            },
          };
        }
        throw new Error(`Unexpected collection in mock: ${name}`);
      },
    },
  };
}

test('MongoApplicationRepository implements the complete route-level persistence contract', () => {
  const dummy = new MongoApplicationRepository({ client: null, db: null });
  assert.equal(assertApplicationRepository(dummy), dummy);
  assert.equal(dummy.mode, 'mongodb');
  for (const method of APPLICATION_REPOSITORY_METHODS) {
    assert.equal(typeof dummy[method], 'function', `Method ${method} must be implemented`);
  }
});

test('getSessionUser accepts stored tokenVersion: 0', async () => {
  const user = { _id: 'u-zero', id: 'u-zero', name: 'Zero User', email: 'zero@example.test', role: 'user', tokenVersion: 0 };
  const repo = new MongoApplicationRepository({ client: null, db: createMockMongoDb([user]) });

  const sessionUser = await repo.getSessionUser('u-zero', 0);
  assert.ok(sessionUser, 'User with tokenVersion: 0 must be accepted');
  assert.equal(sessionUser.id, 'u-zero');
  assert.equal(sessionUser.tokenVersion, 0);
});

test('getSessionUser accepts missing/undefined tokenVersion when expected version is 0', async () => {
  // Legacy or imported users where tokenVersion property does not exist
  const legacyUser = { _id: 'u-legacy', id: 'u-legacy', name: 'Legacy User', email: 'legacy@example.test', role: 'user' };
  assert.equal('tokenVersion' in legacyUser, false);

  const repo = new MongoApplicationRepository({ client: null, db: createMockMongoDb([legacyUser]) });

  const sessionUser = await repo.getSessionUser('u-legacy', 0);
  assert.ok(sessionUser, 'User with missing tokenVersion must be accepted for version 0 sessions');
  assert.equal(sessionUser.id, 'u-legacy');
  assert.equal(sessionUser.tokenVersion, 0, 'publicUser normalizes undefined tokenVersion to 0');
});

test('getSessionUser accepts stored tokenVersion: null when expected version is 0', async () => {
  const nullVersionUser = { _id: 'u-null', id: 'u-null', name: 'Null User', email: 'null@example.test', role: 'user', tokenVersion: null };
  const repo = new MongoApplicationRepository({ client: null, db: createMockMongoDb([nullVersionUser]) });

  const sessionUser = await repo.getSessionUser('u-null', 0);
  assert.ok(sessionUser, 'User with null tokenVersion must be accepted for version 0 sessions');
  assert.equal(sessionUser.id, 'u-null');
  assert.equal(sessionUser.tokenVersion, 0);
});

test('getSessionUser rejects genuine token-version mismatches', async () => {
  const users = [
    { _id: 'u-legacy', id: 'u-legacy', name: 'Legacy User', email: 'legacy@example.test', role: 'user' }, // undefined tokenVersion
    { _id: 'u-zero', id: 'u-zero', name: 'Zero User', email: 'zero@example.test', role: 'user', tokenVersion: 0 },
    { _id: 'u-one', id: 'u-one', name: 'Version One User', email: 'one@example.test', role: 'user', tokenVersion: 1 },
  ];
  const repo = new MongoApplicationRepository({ client: null, db: createMockMongoDb(users) });

  // Token has version 1, but user in DB has missing tokenVersion (version 0) -> must reject
  assert.equal(await repo.getSessionUser('u-legacy', 1), null);

  // Token has version 1, but user in DB has tokenVersion 0 -> must reject
  assert.equal(await repo.getSessionUser('u-zero', 1), null);

  // Token has version 0, but user in DB has tokenVersion 1 -> must reject
  assert.equal(await repo.getSessionUser('u-one', 0), null);

  // Token has version 2, user in DB has tokenVersion 1 -> must reject
  assert.equal(await repo.getSessionUser('u-one', 2), null);

  // Token has version 1, user in DB has tokenVersion 1 -> must accept
  const validOne = await repo.getSessionUser('u-one', 1);
  assert.ok(validOne);
  assert.equal(validOne.tokenVersion, 1);
});

test('JWT authentication and session invalidation work with MongoApplicationRepository', async () => {
  const secret = 'test-jwt-secret';
  let dbUser = { _id: 'u-active', id: 'u-active', name: 'Active User', email: 'active@example.test', role: 'user' };

  const db = {
    collection(name) {
      return {
        async findOne(query) {
          // Check query matching against current dbUser
          const expectedVersion = query.$and[1]?.$or ? 0 : query.$and[1]?.tokenVersion;
          const userVersion = Number(dbUser.tokenVersion || 0);
          if (expectedVersion === userVersion) return dbUser;
          return null;
        },
      };
    },
  };
  const repo = new MongoApplicationRepository({ client: null, db });

  // 1. Initial sign-in: legacy user has undefined tokenVersion -> token issued with tokenVersion: 0
  const tokenV0 = signUserToken(dbUser, secret);
  const sessionV0 = await findVerifiedUserFromToken(tokenV0, repo, secret);
  assert.ok(sessionV0, 'Initial token for legacy user must authenticate successfully');
  assert.equal(sessionV0.id, 'u-active');

  // 2. User changes password or resets account: dbUser.tokenVersion is incremented to 1
  dbUser = { ...dbUser, tokenVersion: 1 };

  // 3. Old session token (tokenV0) must now be rejected
  const invalidatedSession = await findVerifiedUserFromToken(tokenV0, repo, secret);
  assert.equal(invalidatedSession, null, 'Old token must be rejected after tokenVersion is incremented');

  // 4. New token issued after password change (tokenV1) must be accepted
  const tokenV1 = signUserToken(dbUser, secret);
  const sessionV1 = await findVerifiedUserFromToken(tokenV1, repo, secret);
  assert.ok(sessionV1, 'New token with incremented tokenVersion must authenticate successfully');
  assert.equal(sessionV1.tokenVersion, 1);
});

test('resolvePersistenceConfig validates mongodb mode and settings', () => {
  assert.throws(
    () => resolvePersistenceConfig({ PERSISTENCE_MODE: 'mongodb' }),
    /requires MONGODB_URI/
  );

  const config = resolvePersistenceConfig({
    PERSISTENCE_MODE: 'mongodb',
    MONGODB_URI: 'mongodb+srv://user:pass@cluster.mongodb.net/?retryWrites=true&w=majority',
  });
  assert.equal(config.mode, 'mongodb');
  assert.equal(config.dbName, 'owntrace');
  assert.equal(config.pool.max, 10);
  assert.equal(config.pool.min, 1);

  const customConfig = resolvePersistenceConfig({
    PERSISTENCE_MODE: 'mongodb',
    MONGODB_URI: 'mongodb+srv://user:pass@cluster.mongodb.net/?retryWrites=true&w=majority',
    MONGODB_DB_NAME: 'custom_db',
    MONGO_POOL_MAX: '25',
    MONGO_POOL_MIN: '5',
  });
  assert.equal(customConfig.dbName, 'custom_db');
  assert.equal(customConfig.pool.max, 25);
  assert.equal(customConfig.pool.min, 5);
});

test('resolvePersistenceConfig auto-encodes raw special characters in MongoDB URI', () => {
  const rawWithAt = resolvePersistenceConfig({
    PERSISTENCE_MODE: 'mongodb',
    MONGODB_URI: 'mongodb+srv://khushi_mongo_db:khushi@12345@cluster0.tqq0ez3.mongodb.net/',
  });
  assert.equal(rawWithAt.connectionString, 'mongodb+srv://khushi_mongo_db:khushi%4012345@cluster0.tqq0ez3.mongodb.net/');

  const alreadyEncoded = resolvePersistenceConfig({
    PERSISTENCE_MODE: 'mongodb',
    MONGODB_URI: 'mongodb+srv://khushi_mongo_db:khushi%4012345@cluster0.tqq0ez3.mongodb.net/?retryWrites=true&w=majority',
  });
  assert.equal(alreadyEncoded.connectionString, 'mongodb+srv://khushi_mongo_db:khushi%4012345@cluster0.tqq0ez3.mongodb.net/?retryWrites=true&w=majority');
});

// --- MongoDB Admin Password Reset Tests ---

test('resetAdminPasswordInMongo rejects when no admin matches the specified email', async () => {
  const { db, usersStore } = createMockResetDb({
    users: [
      { _id: 'a1', id: 'a1', email: 'admin@example.com', role: 'admin', tokenVersion: 0 },
    ],
  });
  await assert.rejects(
    () => resetAdminPasswordInMongo(db, {
      email: 'nonexistent@example.com',
      password: 'ComplexPassword123!',
    }),
    /No unique administrator account matched that email/
  );
  assert.equal(usersStore[0].tokenVersion, 0, 'No user record should be modified');
});

test('resetAdminPasswordInMongo rejects when multiple accounts match the email', async () => {
  const { db, usersStore } = createMockResetDb({
    users: [
      { _id: 'a1', id: 'a1', email: 'admin@example.com', role: 'admin', tokenVersion: 0 },
      { _id: 'a2', id: 'a2', email: 'admin@example.com', role: 'admin', tokenVersion: 0 },
    ],
  });
  await assert.rejects(
    () => resetAdminPasswordInMongo(db, {
      email: 'admin@example.com',
      password: 'ComplexPassword123!',
    }),
    /No unique administrator account matched that email/
  );
  assert.equal(usersStore[0].tokenVersion, 0);
  assert.equal(usersStore[1].tokenVersion, 0);
});

test('resetAdminPasswordInMongo rejects when matched account is not an admin', async () => {
  const { db, usersStore } = createMockResetDb({
    users: [
      { _id: 'u1', id: 'u1', email: 'user@example.com', role: 'user', tokenVersion: 0 },
    ],
  });
  await assert.rejects(
    () => resetAdminPasswordInMongo(db, {
      email: 'user@example.com',
      password: 'ComplexPassword123!',
    }),
    /matched account is not an administrator/
  );
  assert.equal(usersStore[0].tokenVersion, 0);
});

test('validateAdminPassword rejects passwords failing complexity requirements', () => {
  // Too short (< 14 chars)
  assert.throws(() => validateAdminPassword('Short1!Aa'), /14–72 bytes/);
  // Missing uppercase
  assert.throws(() => validateAdminPassword('lowercaseonly123!@#'), /14–72 bytes/);
  // Missing lowercase
  assert.throws(() => validateAdminPassword('UPPERCASEONLY123!@#'), /14–72 bytes/);
  // Missing number
  assert.throws(() => validateAdminPassword('NoNumbersHere!@#AaBb'), /14–72 bytes/);
  // Missing symbol
  assert.throws(() => validateAdminPassword('NoSymbolHere1234AaBb'), /14–72 bytes/);
  // Too long (> 72 bytes)
  assert.throws(() => validateAdminPassword('A'.repeat(73) + 'a1!'), /14–72 bytes/);
  // Non-string
  assert.throws(() => validateAdminPassword(null), /14–72 bytes/);

  // Valid password passes without error
  assert.doesNotThrow(() => validateAdminPassword('ValidAdminPassword123!'));
});

test('resetAdminPasswordInMongo reports failure when database update fails', async () => {
  const { db } = createMockResetDb({
    users: [
      { _id: 'a1', id: 'a1', email: 'admin@example.com', role: 'admin', tokenVersion: 0 },
    ],
    updateFails: true,
  });

  await assert.rejects(
    () => resetAdminPasswordInMongo(db, {
      email: 'admin@example.com',
      password: 'ComplexPassword123!',
    }),
    /Database update failed/
  );
});

test('resetAdminPasswordInMongo increments tokenVersion once and modifies only intended admin', async () => {
  const initialPasswordHash = '$2a$12$oldhashplaceholder';
  const { db, usersStore, auditsStore } = createMockResetDb({
    users: [
      { _id: 'admin-1', id: 'admin-1', email: 'target.admin@owntrace.ai', role: 'admin', tokenVersion: 0, password: initialPasswordHash },
      { _id: 'admin-2', id: 'admin-2', email: 'other.admin@owntrace.ai', role: 'admin', tokenVersion: 2, password: initialPasswordHash },
      { _id: 'user-1', id: 'user-1', email: 'user@owntrace.ai', role: 'user', tokenVersion: 0, password: initialPasswordHash },
    ],
  });

  const result = await resetAdminPasswordInMongo(db, {
    email: 'target.admin@owntrace.ai',
    password: 'NewStrongPassword123!',
  });

  assert.equal(result.ok, true);
  assert.equal(result.userId, 'admin-1');
  assert.equal(result.tokenVersion, 1);

  // Target admin was updated
  const updatedAdmin = usersStore.find((u) => u.id === 'admin-1');
  assert.equal(updatedAdmin.tokenVersion, 1);
  assert.notEqual(updatedAdmin.password, initialPasswordHash);
  assert.equal(await bcrypt.compare('NewStrongPassword123!', updatedAdmin.password), true);

  // Other users remain untouched
  const otherAdmin = usersStore.find((u) => u.id === 'admin-2');
  assert.equal(otherAdmin.tokenVersion, 2);
  assert.equal(otherAdmin.password, initialPasswordHash);

  const regularUser = usersStore.find((u) => u.id === 'user-1');
  assert.equal(regularUser.tokenVersion, 0);
  assert.equal(regularUser.password, initialPasswordHash);

  // Audit record was added
  assert.equal(auditsStore.length, 1);
  assert.equal(auditsStore[0].action, 'account.password_recovered');
  assert.equal(auditsStore[0].actor, 'admin-1');
});

test('Admin session invalidation: existing JWTs become invalid after reset, new token works', async () => {
  const secret = 'jwt-secret-for-test-32bytes-min';
  let adminDoc = {
    _id: 'admin-target',
    id: 'admin-target',
    name: 'Admin User',
    email: 'admin@owntrace.ai',
    role: 'admin',
    tokenVersion: 0,
    password: '$2a$12$initialadminhash',
  };

  // Build repository with dynamic db matching adminDoc state
  const repoDb = {
    collection(name) {
      if (name === 'users') {
        return {
          async findOne(query) {
            const expectedVersion = query.$and[1]?.$or ? 0 : query.$and[1]?.tokenVersion;
            const userVersion = Number(adminDoc.tokenVersion || 0);
            if (expectedVersion === userVersion) return adminDoc;
            return null;
          },
          find(query) {
            return {
              async toArray() {
                if (query.email?.$regex?.test(adminDoc.email)) return [adminDoc];
                return [];
              },
            };
          },
          async updateOne(filter, update) {
            if (update.$set) {
              adminDoc = { ...adminDoc, ...update.$set };
              return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
            }
            return { acknowledged: true, matchedCount: 0, modifiedCount: 0 };
          },
        };
      }
      if (name === 'audits' || name === 'passwordResets') {
        return {
          async insertOne() { return { acknowledged: true }; },
          async deleteMany() { return { acknowledged: true }; },
        };
      }
      throw new Error(`Unexpected collection ${name}`);
    },
  };

  const repository = new MongoApplicationRepository({ client: null, db: repoDb });

  // 1. Issue JWT before password reset (tokenVersion: 0)
  const initialJwt = signUserToken(adminDoc, secret);
  const initialSession = await findVerifiedUserFromToken(initialJwt, repository, secret);
  assert.ok(initialSession, 'Initial session before reset must be valid');
  assert.equal(initialSession.role, 'admin');

  // 2. Perform password reset via resetAdminPasswordInMongo
  const resetResult = await resetAdminPasswordInMongo(repoDb, {
    email: 'admin@owntrace.ai',
    password: 'NewStrongPassword123!',
  });
  assert.equal(resetResult.ok, true);
  assert.equal(adminDoc.tokenVersion, 1);

  // 3. Existing JWT (initialJwt with tokenVersion: 0) must now fail verification
  const staleSession = await findVerifiedUserFromToken(initialJwt, repository, secret);
  assert.equal(staleSession, null, 'Stale JWT must be rejected after password reset increments tokenVersion');

  // 4. Newly issued JWT (with tokenVersion: 1) must be valid
  const freshJwt = signUserToken(adminDoc, secret);
  const freshSession = await findVerifiedUserFromToken(freshJwt, repository, secret);
  assert.ok(freshSession, 'Newly issued JWT must authenticate successfully');
  assert.equal(freshSession.tokenVersion, 1);
  assert.equal(freshSession.role, 'admin');
});

test('MongoApplicationRepository persists and retrieves binary uploads, message uploads, and asset uploads', async () => {
  const collections = new Map();
  function getCol(name) {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  }

  const mockDb = {
    collection(name) {
      const col = getCol(name);
      return {
        async updateOne(filter, update, options) {
          if (options?.upsert && !col.has(filter._id)) {
            col.set(filter._id, { ...update.$set });
            return { acknowledged: true, upsertedId: filter._id };
          }
          if (col.has(filter._id) && update.$set) {
            col.set(filter._id, { ...col.get(filter._id), ...update.$set });
            return { acknowledged: true, modifiedCount: 1 };
          }
          return { acknowledged: true };
        },
        async findOne(query) {
          return col.get(query._id) || null;
        },
      };
    },
  };

  const repo = new MongoApplicationRepository({ client: null, db: mockDb });

  // 1. Report Uploads
  const imgData = Buffer.from('fake-image-bytes');
  await repo.saveUpload('report-1.jpg', { data: imgData, mimetype: 'image/jpeg' });
  const retrievedImg = await repo.getUpload('report-1.jpg');
  assert.ok(retrievedImg);
  assert.equal(retrievedImg.filename, 'report-1.jpg');
  assert.equal(retrievedImg.mimetype, 'image/jpeg');
  assert.deepEqual(retrievedImg.data, imgData);

  // 2. Message Uploads
  const msgData = Buffer.from('fake-msg-bytes');
  await repo.saveMessageUpload('msg-att-1.png', { data: msgData, mimetype: 'image/png' });
  const retrievedMsg = await repo.getMessageUpload('msg-att-1.png');
  assert.ok(retrievedMsg);
  assert.equal(retrievedMsg.filename, 'msg-att-1.png');
  assert.equal(retrievedMsg.mimetype, 'image/png');
  assert.deepEqual(retrievedMsg.data, msgData);

  // 3. Asset Uploads
  const assetData = Buffer.from('fake-asset-bytes');
  await repo.saveAssetUpload('asset-1.webp', { data: assetData, mimetype: 'image/webp' });
  const retrievedAsset = await repo.getAssetUpload('asset-1.webp');
  assert.ok(retrievedAsset);
  assert.equal(retrievedAsset.filename, 'asset-1.webp');
  assert.equal(retrievedAsset.mimetype, 'image/webp');
  assert.deepEqual(retrievedAsset.data, assetData);

  // 4. Missing items return null
  assert.equal(await repo.getUpload('nonexistent.jpg'), null);
  assert.equal(await repo.getMessageUpload('nonexistent.png'), null);
  assert.equal(await repo.getAssetUpload('nonexistent.webp'), null);
});
