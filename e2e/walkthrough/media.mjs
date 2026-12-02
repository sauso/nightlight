// Optional step of the walkthrough container (start.sh): runs after demoSeed.js and prepare.mjs, and only when
// run.sh was given a media folder (WALK_MEDIA). Without it the captures keep the plain synthetic picture from
// make-loop.sh and initials in place of photos, which is what a checkout with no media produces.
//
// What it changes, for each of the seed's two children (Avery and Riley), so the screenshots read as a real
// household rather than a test fixture:
//   - the camera reads its own fake-camera path (fakecam-media-paths.yml) instead of the shared /demo placeholder;
//   - the child gets a profile photo (the seed leaves it empty, so the app draws initials);
//   - the seeded alert snapshots, recording and timelapse show that child, not the placeholder picture.
//
// Same idea as nightlight-website/demo/personalise.mjs, which does it for the public demo. They are two copies on
// purpose: that one lives in the website's repo and also renames the demo's guest account, this one must not (the
// walkthrough signs in as the throwaway admin that prepare.mjs creates).
//
// It refuses (non-zero exit, the container stops) when the seed's shape has changed under it, instead of quietly
// photographing the placeholder. The media files are NOT in this repo: see .claude/skills/update-screenshots.
import fs from 'node:fs';
import path from 'node:path';
import db from '/app/src/db.js';
import { DETECTION_SNAPSHOTS_DIR, resolveSnapshotDir } from '/app/src/lib/dataPaths.js';
import { MAX_PHOTO_LEN } from '/app/src/lib/photo.js';

// `name` is the file prefix in the media folder (avery.mp4, avery-clip.mp4, avery.jpg, avery-photo.jpg); the ids are
// the seed's (src/lib/demoSeed.js, CHILDREN).
const CHILDREN = [
  { name: 'avery', childId: 'demo-child-avery', cameraId: 'demo-camera-avery' },
  { name: 'riley', childId: 'demo-child-riley', cameraId: 'demo-camera-riley' },
];

const assetDir = '/app/demo';
const dataDir = path.resolve(process.env.DATA_DIR || '/app/data');
const clipsDir = path.resolve(process.env.CLIPS_DIR || path.join(dataDir, 'clips'));
const snapshotsDir = resolveSnapshotDir(DETECTION_SNAPSHOTS_DIR, dataDir);

const read = (name) => {
  const file = path.join(assetDir, name);
  if (!fs.existsSync(file)) throw new Error(`${name} is missing from the media folder`);
  return file;
};
const expectOne = (result, what) => {
  if (result.changes !== 1) throw new Error(`expected to update exactly one ${what}, updated ${result.changes}`);
};
const overwrite = (dir, relative, source) => fs.copyFileSync(source, path.join(dir, ...relative.split('/')));

// Read every file before the first write, so a missing one stops the container before the database is touched.
const prepared = CHILDREN.map((child) => {
  const photo = `data:image/jpeg;base64,${fs.readFileSync(read(`${child.name}-photo.jpg`)).toString('base64')}`;
  // lib/photo.js refuses a longer one on save; keep the fixture within the real limit.
  if (photo.length > MAX_PHOTO_LEN) throw new Error(`${child.name}-photo.jpg is too large (${photo.length} > ${MAX_PHOTO_LEN})`);
  return { ...child, photo, clipVideo: read(`${child.name}-clip.mp4`), poster: read(`${child.name}.jpg`) };
});

db.transaction(() => {
  for (const child of prepared) {
    expectOne(
      db.prepare('UPDATE cameras SET rtsp_url = ? WHERE id = ?').run(`rtsp://127.0.0.1:8555/${child.name}`, child.cameraId),
      `${child.name} camera`,
    );
    expectOne(db.prepare('UPDATE children SET photo = ? WHERE id = ?').run(child.photo, child.childId), `${child.name} child`);

    const events = db.prepare('SELECT id FROM detection_events WHERE camera_id = ?').all(child.cameraId);
    if (events.length === 0) throw new Error(`the seed made no alert snapshots for ${child.name}`);
    for (const { id } of events) overwrite(snapshotsDir, `${id}.jpg`, child.poster);

    const recording = db.prepare('SELECT path, thumb_path FROM recordings WHERE child_id = ?').get(child.childId);
    const timelapse = db.prepare('SELECT path, thumb_path FROM timelapses WHERE child_id = ?').get(child.childId);
    if (!recording || !timelapse) throw new Error(`the seed made no recording or timelapse for ${child.name}`);
    for (const row of [recording, timelapse]) {
      overwrite(clipsDir, row.path, child.clipVideo);
      overwrite(clipsDir, row.thumb_path, child.poster);
    }
    // The seeded rows record the placeholder's size; keep the size the app shows honest.
    const bytes = fs.statSync(child.clipVideo).size;
    db.prepare('UPDATE recordings SET bytes = ? WHERE child_id = ?').run(bytes, child.childId);
    db.prepare('UPDATE timelapses SET bytes = ? WHERE child_id = ?').run(bytes, child.childId);
  }
})();

db.close();
console.log('walkthrough: footage and photos applied to Avery and Riley');
process.exit(0);
