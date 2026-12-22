"use strict";

// Volume by bill type: a permanent record of every time a file was put in one
// of the catalog's top-level folders, so the report can say how many files
// went into each folder on a given day even after they've been moved on,
// archived or deleted.
//
// The record lives in a shared file on OneDrive that every computer's sweeps
// add to (see the Volume section of main.js). Everything here is pure, so the
// rules can be unit tested (test/volume-core.test.js).
//
// A placement is { folder, at, how, hashes, path, path_at }:
//   folder   the top-level folder (subfolders roll up into it)
//   at       when the file was put there, local "YYYY-MM-DDTHH:MM:SS"
//   how      "new"   -- arrived in the catalog here; dated by its created date
//            "moved" -- came from another of the catalog's folders; dated by
//                       its change time, which Windows updates on a move
//            "start" -- already here when tracking started; dated like "new"
//   hashes   the content hashes the file has had while here. Saving a tag
//            changes the hash of an image or a small PDF, so one file can
//            have several.
//   path     where it is (or was last seen) in the folder; path_at is when it
//            got that path, so a computer OneDrive hasn't caught up yet can't
//            put back an old name
//
// A file counts once per folder: one that leaves a folder and later comes
// back isn't counted there again. That keeps the count steady while OneDrive
// is still syncing a move, when computers briefly disagree about where a file
// is.

const { localDateTime } = require("./aging-core");

const HOWS = new Set(["new", "moved", "start"]);

const folderKey = (f) => String(f).toLowerCase();
const pathKey = (p) => String(p).toLowerCase();

// Drops anything malformed, so a hand-edited or damaged entry never breaks a sweep.
function normalizePlacements(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (r) =>
        r &&
        typeof r.folder === "string" &&
        r.folder &&
        typeof r.at === "string" &&
        Array.isArray(r.hashes) &&
        r.hashes.some((h) => typeof h === "string" && h)
    )
    .map((r) => ({
      folder: r.folder,
      at: r.at,
      how: HOWS.has(r.how) ? r.how : "new",
      hashes: [...new Set(r.hashes.filter((h) => typeof h === "string" && h))],
      path: typeof r.path === "string" ? r.path : "",
      path_at: typeof r.path_at === "string" ? r.path_at : "",
    }));
}

const byAt = (a, b) =>
  a.at < b.at ? -1 : a.at > b.at ? 1 : a.folder < b.folder ? -1 : a.folder > b.folder ? 1 : a.path < b.path ? -1 : a.path > b.path ? 1 : 0;

// Placements in the same folder that share a hash are the same file: two
// computers may each have recorded it before seeing the other's record, or
// under different hashes before and after a tag was saved. They become one,
// with the earliest date and the most recent path.
function collapsePlacements(list) {
  const groups = new Map();
  for (const r of list) {
    const k = folderKey(r.folder);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const out = [];
  for (const recs of groups.values()) {
    // union-find over the folder's records, joined by shared hashes
    const parent = recs.map((_, i) => i);
    const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    const owner = new Map();
    recs.forEach((r, i) => {
      for (const h of r.hashes) {
        if (owner.has(h)) parent[find(i)] = find(owner.get(h));
        else owner.set(h, i);
      }
    });
    const comps = new Map();
    recs.forEach((r, i) => {
      const root = find(i);
      if (!comps.has(root)) comps.set(root, []);
      comps.get(root).push(r);
    });
    for (const members of comps.values()) {
      members.sort(byAt);
      const first = members[0];
      const latestPath = members.reduce((best, r) => (r.path && (!best.path || r.path_at > best.path_at) ? r : best), first);
      out.push({
        folder: first.folder,
        at: first.at,
        how: first.how,
        hashes: [...new Set(members.flatMap((r) => r.hashes))],
        path: latestPath.path,
        path_at: latestPath.path_at,
      });
    }
  }
  return out.sort(byAt);
}

function mergePlacements(a, b) {
  return collapsePlacements([...normalizePlacements(a), ...normalizePlacements(b)]);
}

function mergeSince(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return a < b ? a : b;
}

/**
 * Adds a placement for every file not yet recorded in the folder it's in.
 *
 * files: the bills found now, each { rel, top, hash, createdMs, changedMs }
 *   (temp files, other file types and unreadable files already left out).
 * aliases: [[oldHash, newHash]] -- tags this computer saved since the last
 *   sweep, so a file tagged and then moved straight away is still known as
 *   the same file.
 * firstSeen: the Bill aging report's earliest created date per hash, which
 *   can be earlier than this computer's created date (OneDrive sets that to
 *   when the file reached this computer, and saving a tag resets it).
 * since: when tracking started, or null if this is the first sweep ever.
 *
 * Returns { placements, since }.
 */
function recordPlacements({ placements: existing = [], since = null, files, aliases = [], firstSeen = {}, nowMs }) {
  const now = localDateTime(nowMs);
  const starting = !since;
  const recs = collapsePlacements(
    normalizePlacements(existing).map((r) => {
      const hashes = [...r.hashes];
      for (const [from, to] of aliases) if (hashes.includes(from) && !hashes.includes(to)) hashes.push(to);
      return { ...r, hashes };
    })
  );

  const present = new Set(files.map((f) => f.hash));
  const byHash = new Map(); // folder -> hash -> record
  const byPath = new Map(); // folder -> path -> record
  const index = (r) => {
    const k = folderKey(r.folder);
    if (!byHash.has(k)) byHash.set(k, new Map());
    if (!byPath.has(k)) byPath.set(k, new Map());
    for (const h of r.hashes) byHash.get(k).set(h, r);
    if (r.path) byPath.get(k).set(pathKey(r.path), r);
  };
  recs.forEach(index);

  const clamp = (iso) => (iso > now ? now : iso);
  const sorted = [...files].sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  for (const f of sorted) {
    const k = folderKey(f.top);
    const changed = localDateTime(f.changedMs);
    let rec = byHash.get(k)?.get(f.hash);
    if (!rec) {
      // Same path, and the file recorded there isn't anywhere now: its
      // content changed in place (a tag saved somewhere that didn't tell us).
      const cand = byPath.get(k)?.get(pathKey(f.rel));
      if (cand && !cand.hashes.some((h) => present.has(h))) {
        rec = cand;
        rec.hashes.push(f.hash);
        index(rec);
      }
    }
    if (rec) {
      // Renamed within the folder. A computer still showing the old name has
      // an older change time, so it can't undo the rename.
      if (rec.path !== f.rel && (!rec.path_at || changed > rec.path_at)) {
        if (byPath.get(k).get(pathKey(rec.path)) === rec) byPath.get(k).delete(pathKey(rec.path));
        rec.path = f.rel;
        rec.path_at = changed;
        index(rec);
      }
      continue;
    }

    const created = localDateTime(f.createdMs);
    const arrived = firstSeen[f.hash] && firstSeen[f.hash] < created ? firstSeen[f.hash] : created;
    let at;
    let how;
    const elsewhere = recs.filter((r) => folderKey(r.folder) !== k && r.hashes.includes(f.hash));
    if (starting) {
      how = "start";
      at = arrived;
    } else if (elsewhere.length) {
      // Moved here: a move sets the change time and keeps the created date,
      // and nothing later (a tag, say) can make the change time earlier. A
      // copy is the other way round -- Windows copies the change time along
      // with the file -- so whichever is later. It can't be before the file
      // reached the folder it came from.
      how = "moved";
      const left = elsewhere.reduce((m, r) => (r.at > m ? r.at : m), "");
      at = [changed, created, left].reduce((m, t) => (t > m ? t : m));
    } else {
      how = "new";
      at = arrived;
    }
    rec = { folder: f.top, at: clamp(at), how, hashes: [f.hash], path: f.rel, path_at: changed };
    recs.push(rec);
    index(rec);
  }

  return { placements: collapsePlacements(recs), since: since || (files.length ? now : null) };
}

/**
 * What became of each placement, for the report: still in the folder (with
 * the bill's id, so the window can open it), moved on to another folder, or
 * gone from the catalog (archived or deleted).
 * bills: the Bill aging report's bills ({ id, hash, path, folder }).
 */
function describePlacements(placements, bills) {
  const byHash = new Map();
  for (const b of bills) {
    if (!byHash.has(b.hash)) byHash.set(b.hash, []);
    byHash.get(b.hash).push(b);
  }
  return placements.map((r) => {
    const now = r.hashes.flatMap((h) => byHash.get(h) || []);
    const here = now.find((b) => folderKey(b.folder) === folderKey(r.folder));
    const where = here || now[0] || null;
    const parts = r.path.split("/");
    return {
      folder: r.folder,
      at: r.at,
      date: r.at.slice(0, 10),
      how: r.how,
      name: parts.at(-1),
      path: r.path,
      subfolder: parts.slice(1, -1).join("/"),
      status: here ? "here" : where ? "moved" : "gone",
      now_folder: where ? where.folder : null,
      id: where ? where.id : null,
    };
  });
}

module.exports = {
  normalizePlacements,
  collapsePlacements,
  mergePlacements,
  mergeSince,
  recordPlacements,
  describePlacements,
};
