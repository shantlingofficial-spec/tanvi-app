import * as Crypto from 'expo-crypto';
import {NativeModules, Platform} from 'react-native';
import {mainStorage} from '../storage/StorageService';
import {
  getTombstoneKey,
  type SyncTombstone,
  type SyncedAudioCacheEntry,
  type SyncedDownload,
  type SyncedFollowedShow,
  type SyncedHistory,
  type SyncedLibraryCollection,
  type SyncedProvidersBlob,
  type SyncedSettingsBlob,
  type SyncedWatchListItem,
  type VegaSyncManifest,
} from './manifest';

/**
 * Cloud sync transport over Firebase Auth + Firestore.
 *
 * Data lives under a shared "space" document (`spaces/{spaceId}`) whose
 * `members` array (user ids) is the security boundary enforced by the
 * Firestore rules in `firestore.rules`. Pairing is QR-first: the TV shows
 * a pairing code/QR (creating only a short-lived pairing request), and the
 * phone — signed in with the email account that owns the sync space —
 * scans/enters the code and approves, adding the TV's uid to that same
 * email-owned space. TVs sign in anonymously only so they can create the
 * pairing request and listen for approval (Fire OS has no Google
 * services); the account identity for sync is always the phone's email.
 *
 * Everything here is lazy-required and guarded: on builds without the
 * Firebase native modules (or without google-services.json) every entry
 * point reports "not configured" and local/folder sync is unaffected.
 */

const CLOUD_SPACE_ID_KEY = 'vega-sync-cloud-space-id';

export interface CloudUser {
  uid: string;
  email: string | null;
}

const getAuth = (): any => {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') return null;
  if (!NativeModules.RNFBAppModule) return null;
  try {
    return require('@react-native-firebase/auth').default();
  } catch {
    return null;
  }
};

const getFirestore = (): any => {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') return null;
  if (!NativeModules.RNFBAppModule) return null;
  try {
    return require('@react-native-firebase/firestore').default();
  } catch {
    return null;
  }
};

export const isCloudConfigured = (): boolean =>
  getAuth() !== null && getFirestore() !== null;

export const getCloudCurrentUser = (): CloudUser | null => {
  try {
    const user = getAuth()?.currentUser;
    return user ? {uid: user.uid, email: user.email ?? null} : null;
  } catch {
    return null;
  }
};

export const onCloudAuthStateChanged = (
  callback: (user: CloudUser | null) => void,
): (() => void) => {
  try {
    const auth = getAuth();
    if (!auth) return () => undefined;
    return auth.onAuthStateChanged((user: any) =>
      callback(user ? {uid: user.uid, email: user.email ?? null} : null),
    );
  } catch {
    return () => undefined;
  }
};

const friendlyAuthError = (error: unknown): Error => {
  const code = (error as {code?: string} | null)?.code ?? '';
  const message = (error as {message?: string} | null)?.message ?? '';
  if (code.includes('invalid-credential') || code.includes('wrong-password')) {
    return new Error('Email or password is incorrect.');
  }
  if (code.includes('email-already-in-use')) {
    return new Error('An account with this email already exists. Sign in instead.');
  }
  if (code.includes('weak-password')) {
    return new Error('Password must be at least 6 characters.');
  }
  if (code.includes('user-not-found')) {
    return new Error('No account found for this email. Create one instead.');
  }
  if (code.includes('network-request-failed')) {
    return new Error('Network error — check your connection and try again.');
  }
  if (
    code.includes('operation-not-allowed') ||
    code.includes('admin-restricted-operation')
  ) {
    return new Error(
      'This sign-in method is not enabled for the cloud project yet. In Firebase Console → Authentication → Sign-in method, enable Email/Password (phone sign-in) and Anonymous (TV/Fire Stick pairing).',
    );
  }
  return new Error(message || 'Cloud sign-in failed.');
};

export const signInWithEmail = async (
  email: string,
  password: string,
): Promise<CloudUser> => {
  const auth = getAuth();
  if (!auth) throw new Error('Cloud sync is not configured in this build.');
  try {
    const credential = await auth.signInWithEmailAndPassword(
      email.trim(),
      password,
    );
    return {uid: credential.user.uid, email: credential.user.email ?? email.trim()};
  } catch (error) {
    throw friendlyAuthError(error);
  }
};

export const createUserWithEmail = async (
  email: string,
  password: string,
): Promise<CloudUser> => {
  const auth = getAuth();
  if (!auth) throw new Error('Cloud sync is not configured in this build.');
  try {
    const credential = await auth.createUserWithEmailAndPassword(
      email.trim(),
      password,
    );
    return {uid: credential.user.uid, email: credential.user.email ?? email.trim()};
  } catch (error) {
    throw friendlyAuthError(error);
  }
};

export const signInAnonymouslyCloud = async (): Promise<CloudUser> => {
  const auth = getAuth();
  if (!auth) throw new Error('Cloud sync is not configured in this build.');
  try {
    const credential = await auth.signInAnonymously();
    return {uid: credential.user.uid, email: credential.user.email ?? null};
  } catch (error) {
    throw friendlyAuthError(error);
  }
};

export const signOutCloud = async (): Promise<void> => {
  try {
    await getAuth()?.signOut();
  } catch {
    // Already signed out / native module unavailable.
  }
  clearCloudSpaceId();
};

export const getCloudSpaceId = (): string | null =>
  mainStorage.getString(CLOUD_SPACE_ID_KEY) || null;

export const setCloudSpaceId = (spaceId: string): void => {
  mainStorage.setString(CLOUD_SPACE_ID_KEY, spaceId);
};

export const clearCloudSpaceId = (): void => {
  mainStorage.delete(CLOUD_SPACE_ID_KEY);
};

const CLOUD_SPACE_SUBCOLLECTIONS = [
  'history',
  'watchlist',
  'collections',
  'followedShows',
  'downloads',
  'tombstones',
  'meta',
  'audioCache',
  'audioCacheMeta',
  'settingsSync',
  'providersSync',
];

/**
 * Permanently deletes a space and every synced record under it, in
 * batches of 400 (Firestore's per-batch limit is 500). Subcollections are
 * cleared first so member rules still pass; the space doc goes last.
 * Idempotent: safe to retry after a partial failure.
 */
export const deleteCloudSpace = async (spaceId: string): Promise<void> => {
  const firestore = getFirestore();
  if (!firestore || !getCloudCurrentUser()) {
    throw new Error('Cloud sync is not configured in this build.');
  }
  const root = firestore.collection('spaces').doc(spaceId);
  for (const name of CLOUD_SPACE_SUBCOLLECTIONS) {
    const collection = root.collection(name);
    for (;;) {
      const snapshot = await collection.limit(400).get();
      if (snapshot.empty) {
        break;
      }
      const batch = firestore.batch();
      snapshot.docs.forEach((doc: any) => batch.delete(doc.reference));
      await batch.commit();
      if (snapshot.docs.length < 400) {
        break;
      }
    }
  }
  await root.delete();
};

/**
 * Find the first space this user belongs to, or create one. Returns its id
 * and stores it as this device's active space.
 */
export const ensureCloudSpace = async (): Promise<string> => {
  const user = getCloudCurrentUser();
  const firestore = getFirestore();
  if (!user || !firestore) {
    throw new Error('Cloud sync is not configured in this build.');
  }
  const existing = await firestore
    .collection('spaces')
    .where('members', 'array-contains', user.uid)
    .limit(1)
    .get();
  if (!existing.empty) {
    const spaceId = existing.docs[0].id as string;
    setCloudSpaceId(spaceId);
    return spaceId;
  }
  const created = await firestore.collection('spaces').add({
    members: [user.uid],
    ownerUid: user.uid,
    createdAt: Date.now(),
  });
  setCloudSpaceId(created.id);
  return created.id;
};

/** Number of members in a space (0 if unreadable). TV uses >1 to know a phone linked. */
export const getCloudSpaceMemberCount = async (
  spaceId: string,
): Promise<number> => {
  const firestore = getFirestore();
  if (!firestore) return 0;
  try {
    const snapshot = await firestore.collection('spaces').doc(spaceId).get();
    const members = snapshot.data()?.members;
    return Array.isArray(members) ? members.length : 0;
  } catch {
    return 0;
  }
};

export interface CloudPairing {
  code: string;
  // Null for QR-first pairings: the TV creates no space; the approving
  // phone supplies its email-owned space id when it approves.
  spaceId: string | null;
}

const generatePairingCode = async (): Promise<string> => {
  const bytes = await Crypto.getRandomBytesAsync(4);
  const value = bytes.reduce((acc, byte) => acc * 256 + byte, 0);
  return String(100000 + (value % 900000));
};

export const createCloudPairing = async (
  deviceName: string,
): Promise<CloudPairing> => {
  const user = getCloudCurrentUser();
  const firestore = getFirestore();
  if (!user || !firestore) {
    throw new Error('Cloud sync is not configured in this build.');
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = await generatePairingCode();
    const ref = firestore.collection('pairing').doc(code);
    // RN Firebase DocumentReference has no create(); use get+set.
    // exists is a METHOD in this SDK — snapshot.exists() must be called.
    // The pairing get rule allows reads of nonexistent docs (exists()
    // branch in firestore.rules), so this get returns exists() === false
    // for a free code instead of permission-denied.
    const snapshot = await ref.get();
    if (snapshot.exists()) {
      continue;
    }
    // QR-first: spaceId stays null until approval. The TV only requests
    // pairing; the phone's email-owned space is attached by
    // approveCloudPairing. (Explicit null keeps Firestore rules simple.)
    await ref.set({
      spaceId: null,
      forUid: user.uid,
      deviceName,
      status: 'pending',
      createdAt: Date.now(),
      expiresAt: Date.now() + 10 * 60 * 1000,
    });
    return {code, spaceId: null};
  }
  throw new Error('Could not create a pairing code. Please try again.');
};

export const deleteCloudPairing = async (code: string): Promise<void> => {
  try {
    await getFirestore()?.collection('pairing').doc(code).delete();
  } catch {
    // Expired pairings are rejected by the server after their TTL anyway.
  }
};

export const onCloudPairingStatus = (
  code: string,
  callback: (status: string, spaceId: string | null) => void,
): (() => void) => {
  const firestore = getFirestore();
  if (!firestore) return () => undefined;
  return firestore
    .collection('pairing')
    .doc(code)
    .onSnapshot(
      (snapshot: any) => {
        const data = snapshot.data();
        callback(
          typeof data?.status === 'string' ? data.status : 'missing',
          typeof data?.spaceId === 'string' ? data.spaceId : null,
        );
      },
      () => undefined,
    );
};

export const buildCloudPairingQr = (code: string): string =>
  `tanvi-cloud://activate?code=${code}`;

export const parseCloudPairingQr = (raw: string): string | null => {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'tanvi-cloud:' || url.hostname !== 'activate') {
      return null;
    }
    const code = url.searchParams.get('code') ?? '';
    return /^\d{6}$/.test(code) ? code : null;
  } catch {
    return null;
  }
};

/**
 * Phone-side approval: add this signed-in user to the pairing's space and
 * mark the pairing approved. Returns the space id to start syncing.
 */
export const approveCloudPairing = async (code: string): Promise<string> => {
  const user = getCloudCurrentUser();
  const firestore = getFirestore();
  if (!user || !firestore) {
    throw new Error('Sign in to TANVI cloud with your email first, then scan the TV code.');
  }
  const pairingRef = firestore.collection('pairing').doc(code);
  const snapshot = await pairingRef.get();
  if (!snapshot.exists()) {
    throw new Error('This pairing code is no longer valid. Start again on the TV.');
  }
  const data = snapshot.data();
  if (typeof data?.expiresAt !== 'number' || Date.now() > data.expiresAt) {
    throw new Error('This pairing code has expired. Start again on the TV.');
  }
  if (data?.status !== 'pending') {
    throw new Error('This code was already used. Start again on the TV.');
  }
  const tvUid = typeof data?.forUid === 'string' ? data.forUid : null;
  if (!tvUid) {
    throw new Error('The TV pairing is incomplete. Start again on the TV.');
  }
  // The approving phone's email account owns the sync space: QR-first
  // pairings carry no spaceId, so use (finding or creating) this phone's
  // own space. Legacy pairings from older TV builds already carry the
  // TV-created space id and keep using it.
  const existingSpaceId =
    typeof data?.spaceId === 'string' && data.spaceId ? data.spaceId : null;
  const spaceId = existingSpaceId ?? (await ensureCloudSpace());
  // Union instead of replace: preserves any existing members of the space
  // (the update rule allows a members-only change growing the list by <= 2).
  const unionMembers = (firestore as any).FieldValue?.arrayUnion?.(
    ...[user.uid, tvUid].filter(Boolean),
  );
  await firestore
    .collection('spaces')
    .doc(spaceId)
    .update({
      members:
        unionMembers ?? [...new Set([user.uid, tvUid].filter(Boolean))],
    });
  await pairingRef.update({
    status: 'approved',
    approvedByUid: user.uid,
    approvedAt: Date.now(),
    // Attach the email-owned space so the TV listener learns where to sync.
    ...(existingSpaceId ? {} : {spaceId}),
  });
  setCloudSpaceId(spaceId);
  return spaceId;
};

// --- Document fetch/publish (manifest-shaped) ---

const docHash = async (key: string): Promise<string> =>
  Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, key);

const lastSyncedSerialized = new Map<string, string>();

const collectionRecords = async (
  firestore: any,
  spaceId: string,
  collection: string,
): Promise<Array<Record<string, any>>> => {
  try {
    const snapshot = await firestore
      .collection('spaces')
      .doc(spaceId)
      .collection(collection)
      .get();
    return snapshot.docs.map((doc: any) => doc.data());
  } catch {
    return [];
  }
};

export const fetchCloudManifest = async (
  spaceId: string,
): Promise<VegaSyncManifest> => {
  const firestore = getFirestore();
  if (!firestore) {
    throw new Error('Cloud sync is not configured in this build.');
  }
  const [
    historyDocs,
    watchlistDocs,
    collectionDocs,
    followedDocs,
    downloadDocs,
    tombstoneDocs,
    audioCacheDocs,
    audioMetaDocs,
    settingsDocs,
    providersDocs,
  ] = await Promise.all([
    collectionRecords(firestore, spaceId, 'history'),
    collectionRecords(firestore, spaceId, 'watchlist'),
    collectionRecords(firestore, spaceId, 'collections'),
    collectionRecords(firestore, spaceId, 'followedShows'),
    collectionRecords(firestore, spaceId, 'downloads'),
    collectionRecords(firestore, spaceId, 'tombstones'),
    collectionRecords(firestore, spaceId, 'audioCache'),
    collectionRecords(firestore, spaceId, 'audioCacheMeta'),
    collectionRecords(firestore, spaceId, 'settingsSync'),
    collectionRecords(firestore, spaceId, 'providersSync'),
  ]);
  let progressClearedAt = 0;
  try {
    const meta = await firestore
      .collection('spaces')
      .doc(spaceId)
      .collection('meta')
      .doc('state')
      .get();
    const cleared = meta.data()?.progressClearedAt;
    if (typeof cleared === 'number') progressClearedAt = cleared;
  } catch {
    // Meta doc is optional; missing means nothing was ever cleared.
  }

  const byKey = (
    docs: Array<Record<string, any>>,
    keyOf: (doc: Record<string, any>) => string | null,
  ): Record<string, any> => {
    const out: Record<string, any> = {};
    for (const doc of docs) {
      const key = keyOf(doc);
      if (key) out[key] = doc;
    }
    return out;
  };

  return {
    schemaVersion: 1,
    deviceId: 'cloud',
    revision: 0,
    generatedAt: Date.now(),
    downloads: byKey(downloadDocs, doc => (typeof doc.id === 'string' ? doc.id : null)) as Record<string, SyncedDownload>,
    history: byKey(historyDocs, doc => (typeof doc.id === 'string' ? doc.id : null)) as Record<string, SyncedHistory>,
    watchlist: byKey(watchlistDocs, doc => (typeof doc.link === 'string' ? doc.link : null)) as Record<string, SyncedWatchListItem>,
    collections: byKey(collectionDocs, doc => (typeof doc.id === 'string' ? doc.id : null)) as Record<string, SyncedLibraryCollection>,
    followedShows: byKey(followedDocs, doc => (typeof doc.id === 'string' ? doc.id : null)) as Record<string, SyncedFollowedShow>,
    audioCache: byKey(audioCacheDocs, doc => (typeof doc.key === 'string' ? doc.key : null)) as Record<string, SyncedAudioCacheEntry>,
    audioScanCompletedAt:
      (audioMetaDocs[0]?.completedAtByScanKey as
        | Record<string, number>
        | undefined) || {},
    settings: (settingsDocs[0] as SyncedSettingsBlob | undefined) || {
      values: {},
      updatedAt: 0,
    },
    providers: (providersDocs[0] as SyncedProvidersBlob | undefined) || {
      installed: [],
      sources: [],
      modules: [],
      updatedAt: 0,
    },
    tombstones: byKey(
      tombstoneDocs,
      doc =>
        typeof doc.kind === 'string' && typeof doc.id === 'string'
          ? getTombstoneKey(doc.kind as SyncTombstone['kind'], doc.id)
          : null,
    ) as Record<string, SyncTombstone>,
    progressClearedAt,
  };
};

type PendingCloudWrite =
  | {path: string; kind: 'set'; data: Record<string, any>; serialized: string}
  | {path: string; kind: 'delete'; serialized: string};

/** Recursively remove `undefined` values — Firestore rejects them outright. */
const stripUndefined = (value: any): any => {
  if (Array.isArray(value)) {
    return value.map(stripUndefined).filter(item => item !== undefined);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out;
  }
  return value;
};

/** Write only records that changed since the last successful publish. */
export const publishCloudManifest = async (
  spaceId: string,
  manifest: VegaSyncManifest,
): Promise<void> => {
  const firestore = getFirestore();
  if (!firestore) {
    throw new Error('Cloud sync is not configured in this build.');
  }
  const root = firestore.collection('spaces').doc(spaceId);
  const writes: PendingCloudWrite[] = [];
  const seenPaths = new Set<string>();

  const queueRecord = async (
    collection: string,
    recordKey: string,
    data: Record<string, any>,
  ) => {
    const docId = await docHash(recordKey);
    const path = `spaces/${spaceId}/${collection}/${docId}`;
    seenPaths.add(path);
    const cleaned = stripUndefined(data);
    const serialized = JSON.stringify(cleaned);
    if (lastSyncedSerialized.get(path) !== serialized) {
      writes.push({path, kind: 'set', data: cleaned, serialized});
    }
  };

  for (const item of Object.values(manifest.history || {})) {
    await queueRecord('history', item.id, {...item});
  }
  for (const item of Object.values(manifest.watchlist || {})) {
    await queueRecord('watchlist', item.link, {...item});
  }
  for (const item of Object.values(manifest.collections || {})) {
    await queueRecord('collections', item.id, {...item});
  }
  for (const item of Object.values(manifest.followedShows || {})) {
    await queueRecord('followedShows', item.id, {...item});
  }
  for (const item of Object.values(manifest.audioCache || {})) {
    await queueRecord('audioCache', item.key, {...item});
  }
  if (
    manifest.audioScanCompletedAt &&
    Object.keys(manifest.audioScanCompletedAt).length > 0
  ) {
    await queueRecord('audioCacheMeta', 'completedScans', {
      completedAtByScanKey: manifest.audioScanCompletedAt,
    });
  }
  if (manifest.settings) {
    await queueRecord('settingsSync', 'blob', {...manifest.settings});
  }
  if (manifest.providers) {
    await queueRecord('providersSync', 'blob', {...manifest.providers});
  }
  for (const item of Object.values(manifest.downloads || {})) {
    await queueRecord('downloads', item.mediaKey || item.id, {...item});
  }
  for (const tombstone of Object.values(manifest.tombstones || {})) {
    const tombstoneKey = getTombstoneKey(tombstone.kind, tombstone.id);
    await queueRecord('tombstones', tombstoneKey, {...tombstone});
    const recordCollection =
      tombstone.kind === 'history'
        ? 'history'
        : tombstone.kind === 'watchlist'
          ? 'watchlist'
          : tombstone.kind === 'collection'
            ? 'collections'
            : tombstone.kind === 'followedShow'
              ? 'followedShows'
              : tombstone.kind === 'audioCache'
                ? 'audioCache'
                : 'downloads';
    const recordKey =
      tombstone.kind === 'download'
        ? tombstone.mediaKey || tombstone.id
        : tombstone.id;
    const recordDocId = await docHash(recordKey);
    const recordPath = `spaces/${spaceId}/${recordCollection}/${recordDocId}`;
    seenPaths.add(recordPath);
    writes.push({path: recordPath, kind: 'delete', serialized: ''});
  }

  const metaPath = `spaces/${spaceId}/meta/state`;
  const metaData = {
    progressClearedAt: manifest.progressClearedAt ?? 0,
    schemaVersion: manifest.schemaVersion,
  };
  const metaSerialized = JSON.stringify(metaData);
  seenPaths.add(metaPath);
  if (lastSyncedSerialized.get(metaPath) !== metaSerialized) {
    writes.push({path: metaPath, kind: 'set', data: metaData, serialized: metaSerialized});
  }

  // Commit in batches of 400 (Firestore's per-batch limit is 500).
  for (let offset = 0; offset < writes.length; offset += 400) {
    const batch = firestore.batch();
    for (const write of writes.slice(offset, offset + 400)) {
      const segments = write.path.split('/');
      const ref = segments.length === 5
        ? root.collection(segments[2]).doc(segments[4])
        : root.collection('meta').doc('state');
      if (write.kind === 'set') {
        batch.set(ref, write.data);
      } else {
        batch.delete(ref);
      }
    }
    await batch.commit();
    for (const write of writes.slice(offset, offset + 400)) {
      if (write.kind === 'set') {
        lastSyncedSerialized.set(write.path, write.serialized);
      } else {
        lastSyncedSerialized.delete(write.path);
      }
    }
  }
  // Forget records that vanished without a tombstone (defensive cleanup of
  // the local diff cache only; cloud state is driven by tombstones).
  for (const path of [...lastSyncedSerialized.keys()]) {
    if (path.startsWith(`spaces/${spaceId}/`) && !seenPaths.has(path)) {
      lastSyncedSerialized.delete(path);
    }
  }
}

/** Subscribe to every record collection; callback fires on any remote change. */
export const subscribeCloudChanges = (
  spaceId: string,
  callback: () => void,
): (() => void) => {
  const firestore = getFirestore();
  if (!firestore) return () => undefined;
  const root = firestore.collection('spaces').doc(spaceId);
  const unsubscribes = [
    'history',
    'watchlist',
    'collections',
    'followedShows',
    'downloads',
    'tombstones',
    'audioCache',
    'audioCacheMeta',
    'settingsSync',
    'providersSync',
  ].map(collection =>
    root.collection(collection).onSnapshot(() => callback(), () => undefined),
  );
  unsubscribes.push(
    root
      .collection('meta')
      .doc('state')
      .onSnapshot(() => callback(), () => undefined),
  );
  return () => {
    unsubscribes.forEach(unsubscribe => {
      try {
        unsubscribe();
      } catch {
        // Already stopped.
      }
    });
  };
};
