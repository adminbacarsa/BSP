/**
 * Sella empresaId en libro_guardia y personal_autorizado a partir del objetivo.
 * No inventa empresa: si el objetivo no está en un cliente con empresaId, queda sin tocar.
 *
 * Dry-run (no escribe):
 *   node scripts/backfill-libro-empresa.mjs
 *
 * Producción:
 *   node scripts/backfill-libro-empresa.mjs --apply --allow-prod
 */

import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { initializeApp, getApps, cert } = require('firebase-admin/app');
const { getFirestore, FieldPath, FieldValue } = require('firebase-admin/firestore');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PAGE = 400;
const BATCH = 400;
const COLECCIONES = ['libro_guardia', 'personal_autorizado'];

function args() {
  const raw = process.argv.slice(2);
  return {
    apply: raw.includes('--apply'),
    allowProd: raw.includes('--allow-prod'),
  };
}

function clean(v) {
  return String(v ?? '').trim();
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

function mapaObjetivos(snap) {
  const porObjetivo = new Map();
  const porCliente = new Map();
  for (const d of snap.docs) {
    const data = d.data() || {};
    const empresaId = clean(data.empresaId);
    const clientId = d.id;
    if (empresaId) porCliente.set(clientId, empresaId);
    const objetivos = Array.isArray(data.objetivos) ? data.objetivos : [];
    for (const obj of objetivos) {
      const objectiveId = clean(obj?.id || obj?.objectiveId);
      if (!objectiveId || !empresaId) continue;
      const previo = porObjetivo.get(objectiveId);
      if (previo && previo.empresaId !== empresaId) {
        porObjetivo.set(objectiveId, { empresaId: '', clientId: '', conflicto: true });
        continue;
      }
      if (!previo?.conflicto) porObjetivo.set(objectiveId, { empresaId, clientId, conflicto: false });
    }
  }
  return { porObjetivo, porCliente };
}

async function pagina(db, col) {
  const docs = [];
  let last;
  for (;;) {
    let q = db.collection(col).orderBy(FieldPath.documentId()).limit(PAGE);
    if (last) q = q.startAfter(last);
    const snap = await q.get();
    if (snap.empty) break;
    docs.push(...snap.docs);
    last = snap.docs[snap.docs.length - 1];
    if (snap.size < PAGE) break;
  }
  return docs;
}

function resolver(data, mapas) {
  const objectiveId = clean(data.objectiveId);
  const clientId = clean(data.clientId);
  const porObj = objectiveId ? mapas.porObjetivo.get(objectiveId) : null;
  if (porObj?.conflicto) return { estado: 'conflicto', objectiveId, clientId };
  if (porObj?.empresaId) {
    return { estado: 'ok', empresaId: porObj.empresaId, clientId: clientId || porObj.clientId, objectiveId };
  }
  const porCliente = clientId ? mapas.porCliente.get(clientId) : '';
  if (porCliente) return { estado: 'ok', empresaId: porCliente, clientId, objectiveId };
  return { estado: 'huerfano', objectiveId, clientId };
}

async function main() {
  const { apply, allowProd } = args();
  const emulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
  if (apply && !emulator && !allowProd) {
    console.error('Para escribir en producción: --apply --allow-prod');
    process.exit(1);
  }
  console.log(emulator ? `Emulador ${process.env.FIRESTORE_EMULATOR_HOST}` : 'Producción comtroldata');
  console.log(apply ? 'MODO ESCRITURA' : 'DRY-RUN (no escribe)');

  const db = initDb();
  const clients = await db.collection('clients').get();
  const mapas = mapaObjetivos(clients);
  console.log(`Clientes con empresa: ${mapas.porCliente.size}. Objetivos mapeados: ${mapas.porObjetivo.size}.`);

  for (const col of COLECCIONES) {
    const docs = await pagina(db, col);
    const ya = [];
    const listos = [];
    const huerfanos = [];
    const conflictos = [];
    for (const d of docs) {
      const data = d.data() || {};
      if (clean(data.empresaId)) {
        ya.push(d.id);
        continue;
      }
      const res = resolver(data, mapas);
      if (res.estado === 'ok') listos.push({ ref: d.ref, id: d.id, ...res });
      else if (res.estado === 'conflicto') conflictos.push({ id: d.id, ...res });
      else huerfanos.push({ id: d.id, ...res });
    }
    const porEmpresa = {};
    for (const row of listos) porEmpresa[row.empresaId] = (porEmpresa[row.empresaId] || 0) + 1;
    console.log(`\n${col}: ${docs.length} docs. ya=${ya.length} sellar=${listos.length} huerfanos=${huerfanos.length} conflictos=${conflictos.length}`);
    console.log('  por empresa:', porEmpresa);
    if (huerfanos.length) console.log('  huerfanos (máx 15):', huerfanos.slice(0, 15));
    if (conflictos.length) console.log('  conflictos (máx 15):', conflictos.slice(0, 15));

    if (!apply || listos.length === 0) continue;
    let escritos = 0;
    for (let i = 0; i < listos.length; i += BATCH) {
      const chunk = listos.slice(i, i + BATCH);
      const batch = db.batch();
      for (const row of chunk) {
        const patch = {
          empresaId: row.empresaId,
          empresaIdBackfilledAt: FieldValue.serverTimestamp(),
          empresaIdBackfilledBy: 'scripts/backfill-libro-empresa.mjs',
        };
        if (row.clientId) patch.clientId = row.clientId;
        batch.update(row.ref, patch);
      }
      await batch.commit();
      escritos += chunk.length;
      console.log(`  escritos ${escritos}/${listos.length}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
