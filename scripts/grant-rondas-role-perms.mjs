/**
 * Agrega permisos RONDAS a roles operativos / admin.
 * - SUPERVISION create/update → RONDAS read+create+update
 * - OPERATIONS o SUPERVISION read → RONDAS read
 * - ADMIN o CONFIG create/update → RONDAS read+create+update+delete
 * - CONFIG read (ej. SOPORTE) → RONDAS read
 * Solo agrega acciones faltantes; no saca las existentes.
 *
 *   node scripts/grant-rondas-role-perms.mjs
 *   node scripts/grant-rondas-role-perms.mjs --apply --allow-prod
 */

import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { initializeApp, getApps, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function args() {
  const raw = process.argv.slice(2);
  return { apply: raw.includes('--apply'), allowProd: raw.includes('--allow-prod') };
}

function initDb() {
  const emulator = process.env.FIRESTORE_EMULATOR_HOST;
  if (!getApps().length) {
    if (emulator) {
      initializeApp({ projectId: process.env.GCLOUD_PROJECT || 'comtroldata' });
    } else {
      const saPath = path.resolve(__dirname, '../service-account.json');
      try {
        initializeApp({ credential: cert(saPath), projectId: 'comtroldata' });
      } catch {
        initializeApp({ projectId: 'comtroldata' });
      }
    }
  }
  return getFirestore();
}

function asActions(v) {
  return Array.isArray(v) ? [...new Set(v.map((x) => String(x)).filter(Boolean))] : [];
}

function desiredRondas(perms, roleId) {
  const id = String(roleId || '').trim().toUpperCase();
  const ops = asActions(perms.OPERATIONS);
  const sup = asActions(perms.SUPERVISION);
  const conf = asActions(perms.CONFIG);
  const canEditSup = sup.includes('create') || sup.includes('update');
  const canEditConfig = conf.includes('create') || conf.includes('update');
  if (id === 'ADMIN' || canEditConfig) return ['read', 'create', 'update', 'delete'];
  if (canEditSup) return ['read', 'create', 'update'];
  if (
    ops.includes('read') ||
    ops.includes('update') ||
    ops.includes('create') ||
    sup.includes('read') ||
    conf.includes('read')
  ) {
    return ['read'];
  }
  return null;
}

async function main() {
  const { apply, allowProd } = args();
  const emulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
  if (apply && !emulator && !allowProd) {
    console.error('Para escribir en producción: --apply --allow-prod');
    process.exit(1);
  }
  console.log(emulator ? `Emulador ${process.env.FIRESTORE_EMULATOR_HOST}` : 'Producción comtroldata');
  console.log(apply ? 'MODO ESCRITURA' : 'DRY-RUN');

  const db = initDb();
  const snap = await db.collection('roles').get();
  const changes = [];

  for (const d of snap.docs) {
    const data = d.data() || {};
    const perms = { ...(data.permissions || {}) };
    const desired = desiredRondas(perms, d.id);
    if (!desired) continue;
    const before = asActions(perms.RONDAS);
    const after = asActions([...before, ...desired]);
    const missing = desired.filter((a) => !before.includes(a));
    if (!missing.length) continue;

    changes.push({
      id: d.id,
      name: data.name || d.id,
      before,
      after,
    });

    if (apply) {
      perms.RONDAS = after;
      await d.ref.update({ permissions: perms });
    }
  }

  console.log(`Roles a tocar: ${changes.length}`);
  for (const c of changes) {
    console.log(`  ${c.id} (${c.name}): [${c.before.join(',')}] → [${c.after.join(',')}]`);
  }
  if (!apply) console.log('\nSin escritura. Re-ejecutá con --apply --allow-prod');
  else console.log('\nListo.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
