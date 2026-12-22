"use strict";

// The Volume by bill type record (volume-core.js): when a file counts as put
// in a folder, and how the record shared between computers is merged. A
// change here changes the office's historical counts, so it should be a
// deliberate one.

const test = require("node:test");
const assert = require("node:assert/strict");
const volume = require("../volume-core");

const at = (d, h = 12, mi = 0) => new Date(2026, 11, d, h, mi).getTime(); // December 2026
const iso = (d, h = 12, mi = 0) => `2026-12-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}:00`;

function file(rel, hash, extra = {}) {
  return { rel, top: rel.split("/")[0], hash, createdMs: at(1), changedMs: at(1), ...extra };
}

// One sweep after another, like the app does: each starts from the last one's record.
function sweeps(...steps) {
  let state = { placements: [], since: null };
  for (const s of steps) state = volume.recordPlacements({ ...state, ...s });
  return state;
}

const summary = (placements) => placements.map((p) => [p.folder, p.at, p.how, p.path]);

test("the first sweep records what's already in each folder, dated by when it reached the catalog", () => {
  const { placements, since } = sweeps({
    files: [file("UB-04/a.pdf", "a"), file("1500/sub/b.pdf", "b", { createdMs: at(5) })],
    firstSeen: { b: iso(3) },
    nowMs: at(10),
  });
  assert.equal(since, iso(10));
  assert.deepEqual(summary(placements), [
    ["UB-04", iso(1), "start", "UB-04/a.pdf"],
    ["1500", iso(3), "start", "1500/sub/b.pdf"],
  ]);
});

test("a new file is dated by its created date, and a moved one by when it was moved", () => {
  const { placements } = sweeps(
    { files: [file("Inbox/old.pdf", "old")], nowMs: at(10) },
    {
      files: [
        file("Inbox/new.pdf", "new", { createdMs: at(11, 9), changedMs: at(11, 9) }),
        file("UB-04/old.pdf", "old", { changedMs: at(11, 14) }),
      ],
      nowMs: at(11, 15),
    }
  );
  assert.deepEqual(summary(placements), [
    ["Inbox", iso(1), "start", "Inbox/old.pdf"],
    ["Inbox", iso(11, 9), "new", "Inbox/new.pdf"],
    ["UB-04", iso(11, 14), "moved", "UB-04/old.pdf"],
  ]);
});

test("a placement is kept after the file leaves, and a file counts once per folder", () => {
  const { placements } = sweeps(
    { files: [file("Inbox/a.pdf", "a")], nowMs: at(10) },
    { files: [file("UB-04/a.pdf", "a", { changedMs: at(11) })], nowMs: at(11) },
    { files: [file("Inbox/a.pdf", "a", { changedMs: at(12) })], nowMs: at(12) },
    { files: [], nowMs: at(13) }
  );
  assert.deepEqual(summary(placements), [
    ["Inbox", iso(1), "start", "Inbox/a.pdf"],
    ["UB-04", iso(11), "moved", "UB-04/a.pdf"],
  ]);
});

test("a move is never dated before the file reached the folder it came from", () => {
  const { placements } = sweeps(
    { files: [file("Inbox/x.pdf", "x")], nowMs: at(10) },
    { files: [file("Inbox/x.pdf", "x"), file("Inbox/a.pdf", "a", { createdMs: at(11), changedMs: at(11) })], nowMs: at(11) },
    // a change time older than its arrival in Inbox: the move didn't update it
    { files: [file("UB-04/a.pdf", "a", { createdMs: at(11), changedMs: at(5) })], nowMs: at(12) }
  );
  assert.equal(placements.find((p) => p.folder === "UB-04").at, iso(11));
});

test("a copy into another folder is dated by when it was copied", () => {
  // Windows copies the change time along with the file; the created date is the copy's own
  const { placements } = sweeps(
    { files: [file("Inbox/a.pdf", "a")], nowMs: at(10) },
    { files: [file("Inbox/a.pdf", "a"), file("UB-04/a.pdf", "a", { createdMs: at(11, 15), changedMs: at(1) })], nowMs: at(11, 16) }
  );
  assert.deepEqual(summary(placements).at(-1), ["UB-04", iso(11, 15), "moved", "UB-04/a.pdf"]);
});

test("saving a tag that changes a file's hash doesn't count it again", () => {
  const { placements } = sweeps(
    { files: [file("UB-04/scan.jpg", "h1")], nowMs: at(10) },
    // same path, new content hash, old hash gone
    { files: [file("UB-04/scan.jpg", "h2", { createdMs: at(11), changedMs: at(11) })], nowMs: at(11) },
    // then moved on: still the same file
    { files: [file("1500/scan.jpg", "h2", { createdMs: at(11), changedMs: at(12) })], nowMs: at(12) }
  );
  assert.deepEqual(summary(placements), [
    ["UB-04", iso(1), "start", "UB-04/scan.jpg"],
    ["1500", iso(12), "moved", "1500/scan.jpg"],
  ]);
  assert.deepEqual(placements[0].hashes, ["h1", "h2"]);
});

test("a tag saved here and a move before the next sweep: the saved tag's new hash is followed", () => {
  const { placements } = sweeps(
    { files: [file("Inbox/scan.jpg", "h1")], nowMs: at(10) },
    {
      files: [file("UB-04/scan.jpg", "h2", { createdMs: at(11, 9), changedMs: at(11, 9, 1) })],
      aliases: [["h1", "h2"]],
      nowMs: at(11, 10),
    }
  );
  assert.deepEqual(summary(placements).at(-1), ["UB-04", iso(11, 9, 1), "moved", "UB-04/scan.jpg"]);
});

test("a different file arriving under a name already used in the folder is counted", () => {
  const { placements } = sweeps(
    { files: [file("Inbox/scan001.pdf", "a")], nowMs: at(10) },
    { files: [file("UB-04/scan001.pdf", "a", { changedMs: at(11) })], nowMs: at(11) },
    {
      files: [
        file("UB-04/scan001.pdf", "a", { changedMs: at(11) }),
        file("Inbox/scan001.pdf", "b", { createdMs: at(12), changedMs: at(12) }),
      ],
      nowMs: at(12),
    }
  );
  assert.equal(placements.filter((p) => p.folder === "Inbox").length, 2);
});

test("renaming within a folder isn't a new placement", () => {
  const { placements } = sweeps(
    { files: [file("UB-04/scan.pdf", "a")], nowMs: at(10) },
    { files: [file("UB-04/sub/20261211_0900.pdf", "a", { changedMs: at(11) })], nowMs: at(11) }
  );
  assert.deepEqual(summary(placements), [["UB-04", iso(1), "start", "UB-04/sub/20261211_0900.pdf"]]);
});

test("two computers' records merge: earliest date, newest name, and a rename isn't undone", () => {
  const a = [{ folder: "UB-04", at: iso(11, 9), how: "moved", hashes: ["h1"], path: "UB-04/new name.pdf", path_at: iso(11, 10) }];
  const b = [
    { folder: "ub-04", at: iso(11, 11), how: "new", hashes: ["h1", "h2"], path: "UB-04/old name.pdf", path_at: iso(11, 9) },
    { folder: "1500", at: iso(12), how: "new", hashes: ["h3"], path: "1500/c.pdf", path_at: iso(12) },
  ];
  assert.deepEqual(volume.mergePlacements(a, b), [
    { folder: "UB-04", at: iso(11, 9), how: "moved", hashes: ["h1", "h2"], path: "UB-04/new name.pdf", path_at: iso(11, 10) },
    { folder: "1500", at: iso(12), how: "new", hashes: ["h3"], path: "1500/c.pdf", path_at: iso(12) },
  ]);
  // a computer OneDrive hasn't caught up yet still sees the old name, with an older change time
  const { placements } = volume.recordPlacements({
    placements: volume.mergePlacements(a, b),
    since: iso(1),
    files: [file("UB-04/old name.pdf", "h1", { changedMs: at(11, 9) })],
    nowMs: at(13),
  });
  assert.equal(placements[0].path, "UB-04/new name.pdf");
  assert.equal(volume.mergeSince(iso(5), iso(3)), iso(3));
  assert.equal(volume.mergeSince(null, iso(3)), iso(3));
});

test("damaged entries are dropped rather than breaking a sweep", () => {
  const out = volume.normalizePlacements([null, { folder: "UB-04" }, { folder: "UB-04", at: iso(1), hashes: [] }, { folder: "X", at: iso(1), hashes: ["h"], how: "?" }]);
  assert.deepEqual(out, [{ folder: "X", at: iso(1), how: "new", hashes: ["h"], path: "", path_at: "" }]);
  assert.deepEqual(volume.normalizePlacements("nope"), []);
});

test("the report says where each placed file is now", () => {
  const placements = [
    { folder: "Inbox", at: iso(1), how: "start", hashes: ["a"], path: "Inbox/a.pdf", path_at: iso(1) },
    { folder: "UB-04", at: iso(2), how: "moved", hashes: ["a"], path: "UB-04/sub/a.pdf", path_at: iso(2) },
    { folder: "UB-04", at: iso(3), how: "new", hashes: ["b"], path: "UB-04/b.pdf", path_at: iso(3) },
  ];
  const bills = [{ id: "A", hash: "a", path: "UB-04/sub/a.pdf", folder: "UB-04" }];
  const out = volume.describePlacements(placements, bills);
  assert.deepEqual(
    out.map((p) => [p.folder, p.date, p.name, p.subfolder, p.status, p.now_folder, p.id]),
    [
      ["Inbox", "2026-12-01", "a.pdf", "", "moved", "UB-04", "A"],
      ["UB-04", "2026-12-02", "a.pdf", "sub", "here", "UB-04", "A"],
      ["UB-04", "2026-12-03", "b.pdf", "", "gone", null, null],
    ]
  );
});
